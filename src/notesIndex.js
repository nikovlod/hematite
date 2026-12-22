import { extractTags, parseFrontmatter } from './markdown';
import { readNote, saveNoteText } from './vault';
import { compareText, folderOf } from './sorting';

const contents = new Map(); // note uri -> text, kept in memory only so launch stays fast
let generation = 0; // goes up when the index is cleared, so a slow read cannot put old text back
const LINK_PATTERN = /\[\[([^\]|#\n]+)/g;
const BATCH_SIZE = 8;

function linkTargets(text) {
  const targets = [];
  LINK_PATTERN.lastIndex = 0;
  let match = LINK_PATTERN.exec(text);
  while (match !== null) {
    targets.push(match[1].trim().toLowerCase());
    match = LINK_PATTERN.exec(text);
  }
  return targets;
}

/**
 * Reads every note into memory in small parallel batches so search and backlinks work.
 * @param {Array<{uri: string}>} files - The vault's notes.
 * @returns {Promise<void>}
 */
export async function buildIndex(files) {
  const startedAt = generation;
  for (let start = 0; start < files.length && generation === startedAt; start += BATCH_SIZE) {
    const batch = files.slice(start, start + BATCH_SIZE);
    await Promise.all(batch.map(async file => {
      if (contents.has(file.uri)) {
        return;
      }
      try {
        const text = await readNote(file.uri);
        if (generation === startedAt) {
          contents.set(file.uri, text);
        }
      } catch (error) {
        console.warn('Hematite: could not index', file.uri, error);
      }
    }));
  }
}

export function indexNote(uri, text) {
  contents.set(uri, text);
}

export function removeFromIndex(uri) {
  contents.delete(uri);
}

/**
 * Finds notes whose text contains the query.
 * @param {string} query - Lowercase search text.
 * @returns {Set<string>} URIs of matching notes.
 */
export function searchContent(query) {
  const hits = new Set();
  contents.forEach((text, uri) => {
    if (text.toLowerCase().includes(query)) {
      hits.add(uri);
    }
  });
  return hits;
}

const withoutExtension = path => (path.toLowerCase().endsWith('.md') ? path.slice(0, -3) : path);

/**
 * Builds lookups for resolving many links at once.
 * @param {Array<{name: string, path: string}>} files - All notes.
 */
export function linkLookup(files) {
  const byPath = new Map();
  const byName = new Map();
  files.forEach(file => {
    byPath.set(withoutExtension(file.path).toLowerCase(), file);
    const key = file.name.toLowerCase();
    const list = byName.get(key);
    if (list) {
      list.push(file);
    } else {
      byName.set(key, [file]);
    }
  });
  return { byPath, byName };
}

/**
 * Finds the note a [[link]] points to. Notes in different folders may share a name, so like Obsidian:
 * a link with a folder ("Projects/Plan") matches that path; a bare name prefers a note in the linking
 * note's own folder, then the one with the shortest path.
 * @param {string} target - The link text before any | or #.
 * @param {Array|object} files - All notes, or a linkLookup of them.
 * @param {string} [fromPath] - Path of the note that holds the link.
 * @returns {object|undefined} The note, or undefined when nothing matches.
 */
export function resolveLink(target, files, fromPath = '') {
  const lookup = Array.isArray(files) ? linkLookup(files) : files;
  const key = withoutExtension(target.trim()).replace(/^\/+/, '').toLowerCase();
  if (key.includes('/')) {
    const exact = lookup.byPath.get(key);
    if (exact) {
      return exact;
    }
    const name = key.split('/').pop();
    return (lookup.byName.get(name) || []).find(file => withoutExtension(file.path).toLowerCase().endsWith('/' + key));
  }
  const candidates = lookup.byName.get(key);
  if (!candidates) {
    return undefined;
  }
  if (candidates.length === 1) {
    return candidates[0];
  }
  const folder = folderOf(fromPath).toLowerCase();
  return candidates.find(file => folderOf(file.path).toLowerCase() === folder)
    || candidates.slice().sort((a, b) => a.path.split('/').length - b.path.split('/').length || compareText(a.path, b.path))[0];
}

/**
 * The shortest link text that still leads to a note: its name when that is unambiguous, else its path.
 * @param {{name: string, path: string}} note - The note to link to.
 * @param {Array|object} files - All notes, or a linkLookup of them.
 * @param {string} fromPath - Path of the note that will hold the link.
 * @returns {string}
 */
export function linkTextFor(note, files, fromPath) {
  const found = resolveLink(note.name, files, fromPath);
  return found && found.path === note.path ? note.name : withoutExtension(note.path);
}

/**
 * Finds notes that contain a [[wikilink]] to the given note.
 * @param {{name: string, path: string}} note - The target note.
 * @param {Array<{uri: string, name: string, path: string}>} files - All notes.
 * @returns {Array} The linking notes.
 */
export function findBacklinks(note, files) {
  const name = note.name.toLowerCase();
  const lookup = linkLookup(files);
  return files.filter(file => {
    const text = contents.get(file.uri);
    if (!text || file.path === note.path || !text.toLowerCase().includes(name)) {
      return false;
    }
    return linkTargets(text).some(target => {
      const found = resolveLink(target, lookup, file.path);
      return Boolean(found) && found.path === note.path;
    });
  });
}

/**
 * Rewrites links after a note is renamed or moved, so every link still leads where it did before:
 * links to this note follow it, and links to another note that now shares its name get that note's path.
 * @param {{name: string, path: string}} before - The note as it was.
 * @param {{name: string, path: string}} after - The note as it is now.
 * @param {Array} oldFiles - All notes before the change.
 * @param {Array} newFiles - All notes after the change.
 * @param {string} vaultUri - The vault folder URI.
 * @returns {Promise<{changed: number, replaced: Array<{from: string, to: string}>}>}
 */
export async function rewriteLinks(before, after, oldFiles, newFiles, vaultUri) {
  const oldLookup = linkLookup(oldFiles);
  const newLookup = linkLookup(newFiles);
  const names = [before.name.toLowerCase(), after.name.toLowerCase()];
  const pattern = /\[\[([^\]|#\n]+)/g;
  const jobs = [];
  newFiles.forEach(file => {
    const text = contents.get(file.uri);
    if (!text || file.path === after.path) {
      return;
    }
    const lower = text.toLowerCase();
    if (!names.some(name => lower.includes(name))) {
      return;
    }
    const updated = text.replace(pattern, (match, target) => {
      const was = resolveLink(target, oldLookup, file.path);
      if (!was) {
        return match; // A link to nothing may now find the note; that is fine.
      }
      const wanted = was.path === before.path ? after : was;
      const now = resolveLink(target, newLookup, file.path);
      if (now && now.path === wanted.path) {
        return match;
      }
      return '[[' + linkTextFor(wanted, newLookup, file.path);
    });
    if (updated !== text) {
      jobs.push({ file, text, updated });
    }
  });
  const replaced = [];
  // Saves run side by side; each is a separate file.
  await Promise.all(jobs.map(async ({ file, text, updated }) => {
    const replacement = await saveNoteText(vaultUri, file, updated, updated.length < text.length);
    if (replacement) {
      contents.delete(file.uri);
      contents.set(replacement.uri, updated);
      replaced.push({ from: file.uri, to: replacement.uri });
    } else {
      contents.set(file.uri, updated);
    }
  }));
  return { changed: jobs.length, replaced };
}

function tagMap() {
  const map = new Map();
  contents.forEach((text, uri) => {
    extractTags(text).forEach(tag => {
      if (!map.has(tag)) {
        map.set(tag, []);
      }
      map.get(tag).push(uri);
    });
  });
  return map;
}

/**
 * Lists every tag in the vault with how many notes use it.
 * @returns {Array<[string, number]>} Tag and count pairs, most used first.
 */
export function listTags() {
  return Array.from(tagMap().entries())
    .map(([tag, uris]) => [tag, uris.length])
    .sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]));
}

/**
 * Finds notes carrying a tag.
 * @param {string} tag - Tag without the leading #.
 * @returns {Set<string>} URIs of matching notes.
 */
export function searchTag(tag) {
  return new Set(tagMap().get(tag.toLowerCase()) || []);
}

/**
 * Forgets every indexed note. Called when switching vaults.
 */
export function clearIndex() {
  generation += 1;
  contents.clear();
}

function makeSnippet(line, col, length, lineIndex) {
  const start = Math.max(0, col - 40);
  const end = Math.min(line.length, col + length + 80);
  return {
    line: lineIndex,
    col,
    length,
    before: (start > 0 ? '…' : '') + line.slice(start, col),
    match: line.slice(col, col + length),
    after: line.slice(col + length, end) + (end < line.length ? '…' : '')
  };
}

/**
 * Searches note names and note text. Each matching note lists up to three lines that contain the text.
 * @param {string} needle - Lowercase search text.
 * @param {Array<{uri: string, path: string}>} files - All notes.
 * @param {number} [limit] - Stop after this many result rows.
 * @returns {Array<{file: object, nameMatch: boolean, snippets: Array}>}
 */
export function searchVault(needle, files, limit = 150) {
  const results = [];
  let rows = 0;
  for (const file of files) {
    const nameMatch = file.path.toLowerCase().includes(needle);
    const snippets = [];
    const text = needle.length >= 2 ? contents.get(file.uri) : undefined;
    if (text) {
      const lower = text.toLowerCase();
      let from = lower.indexOf(needle);
      if (from !== -1) {
        const lines = text.split('\n');
        let lineStart = 0;
        let lineIndex = 0;
        while (from !== -1 && snippets.length < 3) {
          while (lineIndex < lines.length - 1 && from > lineStart + lines[lineIndex].length) {
            lineStart += lines[lineIndex].length + 1;
            lineIndex += 1;
          }
          const line = lines[lineIndex];
          snippets.push(makeSnippet(line, from - lineStart, needle.length, lineIndex));
          from = lower.indexOf(needle, lineStart + line.length + 1);
        }
      }
    }
    if (nameMatch || snippets.length > 0) {
      results.push({ file, nameMatch, snippets });
      rows += 1 + snippets.length;
      if (rows >= limit) {
        break;
      }
    }
  }
  return results;
}

/**
 * Collects the tags, property names and common property values used across the vault,
 * so the editor can suggest them while you type.
 * @returns {{tags: string[], keys: string[], values: Object<string, string[]>}}
 */
export function buildVocabulary() {
  const tagCounts = new Map();
  const keyCounts = new Map();
  const valueCounts = {};
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  contents.forEach(text => {
    if (text.startsWith('---')) {
      parseFrontmatter(text).properties.forEach(property => {
        bump(keyCounts, property.key);
        if (/^tags?$/i.test(property.key)) {
          return;
        }
        const bucket = valueCounts[property.key] || (valueCounts[property.key] = new Map());
        property.value.split(/,\s*/).forEach(piece => {
          const value = piece.trim();
          if (value && value.length <= 60) {
            bump(bucket, value);
          }
        });
      });
    }
    extractTags(text).forEach(tag => bump(tagCounts, tag));
  });
  const top = (map, limit, minimum) => Array.from(map.entries())
    .filter(entry => entry[1] >= minimum)
    .sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))
    .slice(0, limit)
    .map(entry => entry[0]);
  const values = {};
  Object.keys(valueCounts).forEach(key => {
    // Keys with many different values (dates, links) only suggest values that repeat.
    values[key] = top(valueCounts[key], 30, valueCounts[key].size > 40 ? 2 : 1);
  });
  return { tags: top(tagCounts, 300, 1), keys: top(keyCounts, 60, 1), values };
}
