// One shared collator. On Android, String.prototype.localeCompare builds a new collator on every call,
// which makes sorting a large vault slow; reusing one collator is many times faster.
const collator = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator() : null;

/**
 * Compares two strings the way localeCompare does, only faster.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export const compareText = collator ? collator.compare : (a, b) => a.localeCompare(b);

export const byName = (a, b) => compareText(a.name, b.name);
export const byPath = (a, b) => compareText(a.path, b.path);

/**
 * Returns a new list with the item inserted in name order. The list must already be sorted by name.
 * A binary search needs a dozen comparisons instead of re-sorting every note.
 * @param {Array<{name: string}>} list
 * @param {{name: string}} item
 * @returns {Array}
 */
export function insertByName(list, item) {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (byName(list[middle], item) <= 0) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const next = list.slice();
  next.splice(low, 0, item);
  return next;
}

/**
 * The folder part of a vault path, with a trailing slash, or empty for the vault root.
 * @param {string} path - e.g. "Projects/Plan.md"
 * @returns {string} e.g. "Projects/"
 */
export function folderOf(path) {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash + 1);
}
