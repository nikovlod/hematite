// The private vault's header file: the wrapped keys. Without it the vault cannot be opened, so it is
// never overwritten in place; a spare copy exists until the new one has been written and checked.
import * as FileSystem from 'expo-file-system/legacy';

const SAF = FileSystem.StorageAccessFramework;
export const HEADER_NAME = 'hematite-private.json';
export const SPARE_NAME = 'hematite-private.new.json';

const nameOf = uri => decodeURIComponent(uri.split('/document/')[1] || '').split('/').pop();

async function findFile(rootUri, name) {
  const children = await SAF.readDirectoryAsync(rootUri);
  return children.find(uri => nameOf(uri) === name) || null;
}

function parseHeader(text) {
  const header = JSON.parse(text);
  if (header.format !== 'hematite-private' || header.version !== 1 || !header.password || !header.recovery) {
    throw new Error('Not a private vault header');
  }
  return header;
}

/**
 * @param {string} rootUri
 * @returns {Promise<object|null>} The header, or null when the folder is not a private vault.
 */
export async function readHeader(rootUri) {
  for (const name of [HEADER_NAME, SPARE_NAME]) {
    const uri = await findFile(rootUri, name);
    if (uri) {
      try {
        return parseHeader(await FileSystem.readAsStringAsync(uri));
      } catch (error) {
        console.warn('Hematite: unreadable vault header', error);
      }
    }
  }
  return null;
}

async function writeFresh(rootUri, name, text) {
  const old = await findFile(rootUri, name);
  if (old) {
    await FileSystem.deleteAsync(old, { idempotent: true });
  }
  const uri = await SAF.createFileAsync(rootUri, name, 'application/octet-stream');
  await FileSystem.writeAsStringAsync(uri, text);
  if (await FileSystem.readAsStringAsync(uri) !== text) {
    throw new Error('The vault header was not saved correctly');
  }
  return uri;
}

/**
 * Saves the header. At every moment at least one complete copy is on disk.
 * @param {string} rootUri
 * @param {object} header
 */
export async function writeHeader(rootUri, header) {
  const text = JSON.stringify(header);
  // If only the spare survived an earlier failure, it must not be removed before the main copy exists.
  const main = await findFile(rootUri, HEADER_NAME);
  if (!main && await findFile(rootUri, SPARE_NAME)) {
    await writeFresh(rootUri, HEADER_NAME, text);
  }
  const spare = await writeFresh(rootUri, SPARE_NAME, text);
  await writeFresh(rootUri, HEADER_NAME, text);
  await FileSystem.deleteAsync(spare, { idempotent: true });
}

/**
 * A new private vault must start empty, so no unencrypted files are left lying inside it.
 * @returns {Promise<boolean>}
 */
export async function isEmptyFolder(rootUri) {
  const children = await SAF.readDirectoryAsync(rootUri);
  return children.every(uri => nameOf(uri).startsWith('.'));
}
