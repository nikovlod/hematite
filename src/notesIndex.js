import { extractTags } from './markdown';
import { readNote, writeNote } from './vault';

const contents = new Map(); // note uri -> text, kept in memory only so launch stays fast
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

function escapePattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Reads every note into memory in small parallel batches so search and backlinks work.
 * @param {Array<{uri: string}>} files - The vault's notes.
 * @returns {Promise<void>}
 */
export async function buildIndex(files) {
  for (let start = 0; start < files.length; start += BATCH_SIZE) {
    const batch = files.slice(start, start + BATCH_SIZE);
    await Promise.all(batch.map(async file => {
      if (contents.has(file.uri)) {
        return;
      }
      try {
        contents.set(file.uri, await readNote(file.uri));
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

/**
 * Finds notes that contain a [[wikilink]] to the given note name.
 * @param {string} name - The target note's name.
 * @param {Array<{uri: string, name: string}>} files - All notes.
 * @returns {Array} The linking notes.
 */
export function findBacklinks(name, files) {
  const key = name.toLowerCase();
  return files.filter(file => {
    const text = contents.get(file.uri);
    return Boolean(text) && file.name.toLowerCase() !== key && linkTargets(text).includes(key);
  });
}

/**
 * Rewrites [[oldName]] links in other notes after a rename.
 * @param {string} oldName - The previous note name.
 * @param {string} newName - The new note name.
 * @param {Array<{uri: string}>} files - Notes to check.
 * @returns {Promise<number>} How many notes were changed.
 */
export async function rewriteLinks(oldName, newName, files) {
  const pattern = new RegExp('\\[\\[' + escapePattern(oldName) + '(?=[\\]|#])', 'gi');
  let changed = 0;
  for (const file of files) {
    const text = contents.get(file.uri);
    if (!text || !linkTargets(text).includes(oldName.toLowerCase())) {
      continue;
    }
    const updated = text.replace(pattern, () => '[[' + newName);
    await writeNote(file.uri, updated);
    contents.set(file.uri, updated);
    changed += 1;
  }
  return changed;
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
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * Finds notes carrying a tag.
 * @param {string} tag - Tag without the leading #.
 * @returns {Set<string>} URIs of matching notes.
 */
export function searchTag(tag) {
  return new Set(tagMap().get(tag.toLowerCase()) || []);
}
