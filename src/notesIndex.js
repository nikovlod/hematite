import { extractTags, parseFrontmatter } from './markdown';
import { readNote, saveNoteText } from './vault';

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
export async function rewriteLinks(oldName, newName, files, vaultUri) {
  const pattern = new RegExp('\\[\\[' + escapePattern(oldName) + '(?=[\\]|#])', 'gi');
  let changed = 0;
  const replaced = [];
  for (const file of files) {
    const text = contents.get(file.uri);
    if (!text || !linkTargets(text).includes(oldName.toLowerCase())) {
      continue;
    }
    const updated = text.replace(pattern, () => '[[' + newName);
    const replacement = await saveNoteText(vaultUri, file, updated, updated.length < text.length);
    if (replacement) {
      contents.delete(file.uri);
      contents.set(replacement.uri, updated);
      replaced.push({ from: file.uri, to: replacement.uri });
    } else {
      contents.set(file.uri, updated);
    }
    changed += 1;
  }
  return { changed, replaced };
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

/**
 * Forgets every indexed note. Called when switching vaults.
 */
export function clearIndex() {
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
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(entry => entry[0]);
  const values = {};
  Object.keys(valueCounts).forEach(key => {
    // Keys with many different values (dates, links) only suggest values that repeat.
    values[key] = top(valueCounts[key], 30, valueCounts[key].size > 40 ? 2 : 1);
  });
  return { tags: top(tagCounts, 300, 1), keys: top(keyCounts, 60, 1), values };
}
