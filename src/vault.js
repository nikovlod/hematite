import * as FileSystem from 'expo-file-system/legacy';
import { byName, folderOf } from './sorting';

const SAF = FileSystem.StorageAccessFramework;
const WIKILINK_PATTERN = /(\[\[[^\]]+\]\])/;

// SAF URIs encode the real path in their last segment, e.g. primary%3AVault%2Fa.md
function documentId(uri) {
  const part = uri.split('/document/')[1] || uri.split('/tree/')[1] || '';
  return decodeURIComponent(part);
}

/**
 * Asks Android for access to a vault folder. Permission persists across launches.
 * @returns {Promise<string|null>} The folder URI, or null if the user cancelled.
 */
export async function pickVault() {
  const result = await SAF.requestDirectoryPermissionsAsync();
  if (!result.granted) {
    return null;
  }
  return result.directoryUri;
}

const IMAGE_PATTERN = /\.(png|jpe?g|gif|webp)$/i;

/**
 * Walks the vault and returns its notes, folders and images.
 * @param {string} rootUri - The vault folder URI.
 * @returns {Promise<{notes: Array, folders: Array, attachments: Array}>}
 */
export async function listNotes(rootUri) {
  const rootId = documentId(rootUri);
  const notes = [];
  const folders = [];
  const attachments = [];

  // Returns true when the entry turned out to be a folder.
  async function walk(directoryUri, folderName) {
    let children;
    try {
      children = await SAF.readDirectoryAsync(directoryUri);
    } catch (error) {
      return false;
    }
    await Promise.all(children.map(async uri => {
      const id = documentId(uri);
      const name = id.split('/').pop();
      const path = id.slice(rootId.length + 1);
      if (name.startsWith('.')) {
        return; // Skips .obsidian, .git and other hidden entries.
      }
      if (name.endsWith('.md')) {
        notes.push({ uri, name: name.slice(0, -3), path });
      } else if (IMAGE_PATTERN.test(name)) {
        attachments.push({ uri, name, path });
      } else if (await walk(uri, name)) {
        folders.push({ uri, name, path });
      }
    }));
    // Some providers return an empty list for plain files, so dotted empty entries are not folders.
    return children.length > 0 || !folderName.includes('.');
  }

  await walk(rootUri, '');
  notes.sort(byName);
  folders.sort(byName);
  return { notes, folders, attachments };
}

/**
 * Reads a note's text.
 * @param {string} uri - The note URI.
 * @returns {Promise<string>}
 */
export function readNote(uri) {
  return FileSystem.readAsStringAsync(uri);
}

/**
 * Overwrites a note's text.
 * @param {string} uri - The note URI.
 * @param {string} text - The new contents.
 * @returns {Promise<void>}
 */
export function writeNote(uri, text) {
  return FileSystem.writeAsStringAsync(uri, text);
}

/**
 * Creates an empty note in the vault root.
 * @param {string} directoryUri - The folder to create the note in (the vault root or a sub-folder).
 * @param {string} name - Note name without the .md extension.
 * @param {string} [folderPath] - Vault-relative folder path with a trailing slash, or empty for the root.
 * @returns {Promise<{uri: string, name: string, path: string}>}
 */
export async function createNote(directoryUri, name, folderPath = '', text = '') {
  // octet-stream keeps the exact file name; text/* types can add their own extension.
  // A new document is already empty, so only notes with text need a write.
  const uri = await SAF.createFileAsync(directoryUri, name + '.md', 'application/octet-stream');
  if (text !== '') {
    await FileSystem.writeAsStringAsync(uri, text);
  }
  const savedName = createdName(uri, name);
  return { uri, name: savedName, path: folderPath + savedName + '.md' };
}

// Android quietly adds " (1)" when a file with that name is already on disk, so the name is read
// back from the new URI where the provider puts the path in it.
function createdName(uri, requested) {
  const last = documentId(uri).split('/').pop();
  return last.endsWith('.md') ? last.slice(0, -3) : requested;
}

/**
 * Splits a line into plain text and [[wikilink]] pieces.
 * @param {string} line - One line of markdown.
 * @returns {Array<{text: string, target: string|null}>}
 */
export function splitWikilinks(line) {
  return line.split(WIKILINK_PATTERN).filter(part => part !== '').map(part => {
    if (!WIKILINK_PATTERN.test(part)) {
      return { text: part, target: null };
    }
    const inner = part.slice(2, -2);
    const pieces = inner.split('|');
    const target = pieces[0].split('#')[0].trim();
    const label = pieces.length > 1 ? pieces[1] : inner;
    return { text: label, target };
  });
}

// A note's folder as a URI. Root-level notes live directly in the vault folder.
function parentUri(rootUri, path) {
  const slash = path.lastIndexOf('/');
  if (slash === -1) {
    return rootUri;
  }
  const folder = documentId(rootUri) + '/' + path.slice(0, slash);
  return rootUri.split('/document/')[0] + '/document/' + encodeURIComponent(folder);
}

/**
 * Renames a note by writing a copy under the new name and deleting the old file.
 * Android's folder access has no native rename, so this is the safe equivalent.
 * @param {string} rootUri - The vault folder URI.
 * @param {{uri: string, path: string}} note - The note to rename.
 * @param {string} newName - New name without the .md extension.
 * @param {string} text - The note's current text.
 * @returns {Promise<{uri: string, name: string, path: string}>}
 */
export async function renameNote(rootUri, note, newName, text) {
  const directory = parentUri(rootUri, note.path);
  const folder = folderOf(note.path);
  let source = note;
  if (newName.toLowerCase() === note.name.toLowerCase()) {
    // A change of letter case only: storage that ignores case would see the same name and add " (1)",
    // so the note goes through a temporary name first.
    source = await createNote(directory, newName + ' ~' + Date.now(), folder, text);
    await FileSystem.deleteAsync(note.uri, { idempotent: true });
  }
  const created = await createNote(directory, newName, folder, text);
  await FileSystem.deleteAsync(source.uri, { idempotent: true });
  return created;
}

/**
 * Deletes a note permanently.
 * @param {string} uri - The note URI.
 * @returns {Promise<void>}
 */
export function deleteNote(uri) {
  return FileSystem.deleteAsync(uri, { idempotent: true });
}

/**
 * Creates a folder.
 * @param {string} parentUri - The folder to create it in.
 * @param {string} name - The new folder's name.
 * @returns {Promise<string>} The new folder's URI.
 */
export function makeFolder(parentUri, name) {
  return SAF.makeDirectoryAsync(parentUri, name);
}

/**
 * Moves a note to another folder by writing it there and deleting the original.
 * @param {string} rootUri - The vault folder URI.
 * @param {{uri: string, name: string}} note - The note to move.
 * @param {{uri: string, path: string}|null} destination - Target folder, or null for the vault root.
 * @param {string} text - The note's current text.
 * @returns {Promise<{uri: string, name: string, path: string}>}
 */
export async function moveNote(rootUri, note, destination, text) {
  const directoryUri = destination ? destination.uri : rootUri;
  const folderPath = destination ? destination.path + '/' : '';
  const created = await createNote(directoryUri, note.name, folderPath, text);
  await FileSystem.deleteAsync(note.uri, { idempotent: true });
  return created;
}

/**
 * Saves a picked image into the vault root.
 * @param {string} rootUri - The vault folder URI.
 * @param {string} name - File name including extension.
 * @param {string} base64 - Image data.
 * @param {string} mimeType - image/png or image/jpeg.
 * @returns {Promise<{uri: string, name: string, path: string}>}
 */
export async function saveImage(directoryUri, name, base64, mimeType, folderPath = '') {
  const uri = await SAF.createFileAsync(directoryUri, name, mimeType);
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  const savedName = documentId(uri).split('/').pop();
  return { uri, name: savedName, path: folderPath + savedName };
}

/**
 * A short display name for a vault folder.
 * @param {string} uri - The vault folder URI.
 * @returns {string}
 */
export function vaultName(uri) {
  return documentId(uri).split('/').pop().split(':').pop() || 'Vault';
}

/**
 * Saves a note's text. On some Android versions a write does not shorten a file, so when the new text
 * is shorter the old text can survive at the end of the file and "come back". After a shorter write the
 * file is read back, and if the old tail is still there the note is rewritten as a fresh file with the
 * same name.
 * @param {string} rootUri - The vault folder URI.
 * @param {{uri: string, name: string, path: string}} note - The note being saved.
 * @param {string} text - The new text.
 * @param {boolean} mightHaveShrunk - True when the text is shorter than what was there before.
 * @returns {Promise<{uri: string, name: string, path: string}|null>} The replacement file, or null when the plain write was enough.
 */
export async function saveNoteText(rootUri, note, text, mightHaveShrunk) {
  await FileSystem.writeAsStringAsync(note.uri, text);
  if (!mightHaveShrunk) {
    return null;
  }
  const check = await FileSystem.readAsStringAsync(note.uri);
  if (check === text) {
    return null;
  }
  const directory = parentUri(rootUri, note.path);
  await FileSystem.deleteAsync(note.uri, { idempotent: true });
  const uri = await SAF.createFileAsync(directory, note.name + '.md', 'application/octet-stream');
  await FileSystem.writeAsStringAsync(uri, text);
  return { uri, name: note.name, path: note.path };
}

const MAX_COPY_BYTES = 30 * 1024 * 1024;

async function copyChildren(sourceUri, targetUri) {
  const children = await SAF.readDirectoryAsync(sourceUri);
  for (const child of children) {
    const name = documentId(child).split('/').pop();
    const info = await FileSystem.getInfoAsync(child);
    let isFolder = Boolean(info.isDirectory);
    if (!isFolder) {
      // Some providers do not say; a readable, non-empty listing means it is a folder.
      try {
        isFolder = (await SAF.readDirectoryAsync(child)).length > 0;
      } catch (error) {
        isFolder = false;
      }
    }
    if (isFolder) {
      const inner = await SAF.makeDirectoryAsync(targetUri, name);
      await copyChildren(child, inner);
    } else {
      if (info.size && info.size > MAX_COPY_BYTES) {
        throw new Error('File too large to move: ' + name);
      }
      const data = await FileSystem.readAsStringAsync(child, { encoding: FileSystem.EncodingType.Base64 });
      const created = await SAF.createFileAsync(targetUri, name, 'application/octet-stream');
      await FileSystem.writeAsStringAsync(created, data, { encoding: FileSystem.EncodingType.Base64 });
    }
  }
}

/**
 * Copies a whole folder, with everything inside it, under a new name or into another folder.
 * Android's folder access has no rename or move for folders, so the caller checks the copy and then
 * deletes the original. If anything fails, the partial copy is removed and the original is untouched.
 * @param {{uri: string}} folder - The folder to copy.
 * @param {string} parentUri - Where the copy goes (the vault root or another folder).
 * @param {string} name - The copy's folder name.
 * @returns {Promise<string>} The copy's URI.
 */
export async function copyFolderTo(folder, parentUri, name) {
  const target = await SAF.makeDirectoryAsync(parentUri, name);
  try {
    await copyChildren(folder.uri, target);
  } catch (error) {
    await FileSystem.deleteAsync(target, { idempotent: true });
    throw error;
  }
  return target;
}
