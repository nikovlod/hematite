const SEPARATOR = /^\s*\|?\s*:?-{2,}/;
const LIST_PATTERN = /^(\s*)(?:([-*+]) \[[ xX]\] |([-*+]) |(\d+)\. )/;
const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', '`': '`', '*': '*', '_': '_', '~': '~' };
const CLOSERS = ')]}"`*_~';

export const LIST_STRIP = /^([-*+] \[[ xX]\] |[-*+] |\d+\. )/;
export { LIST_PATTERN };

let counter = 0;

/**
 * Makes a block with a stable id so the editor keeps focus while its text changes.
 * @param {string} text - Raw markdown of the block.
 * @returns {{id: string, text: string}}
 */
export function newBlock(text) {
  counter += 1;
  return { id: 'b' + counter, text };
}

/**
 * Splits a note into editable blocks: properties, code fences, quotes/callouts, tables, and single lines.
 * @param {string} text - Full note text.
 * @returns {Array<{id: string, text: string}>}
 */
export function parseBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  let i = 0;
  if (lines[0].trim() === '---') {
    const close = lines.slice(1).findIndex(line => line.trim() === '---');
    if (close !== -1) {
      blocks.push(newBlock(lines.slice(0, close + 2).join('\n')));
      i = close + 2;
    }
  }
  while (i < lines.length) {
    const line = lines[i];
    const group = [line];
    if (line.trim().startsWith('```')) {
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        group.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        group.push(lines[i]);
      }
      i += 1;
    } else if (line.startsWith('>')) {
      i += 1;
      while (i < lines.length && lines[i].startsWith('>')) {
        group.push(lines[i]);
        i += 1;
      }
    } else if (line.trim().startsWith('|') && i + 1 < lines.length && SEPARATOR.test(lines[i + 1])) {
      i += 1;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        group.push(lines[i]);
        i += 1;
      }
    } else {
      i += 1;
    }
    blocks.push(newBlock(group.join('\n')));
  }
  return blocks;
}

export function serialize(blocks) {
  return blocks.map(block => block.text).join('\n');
}

/**
 * Says how a block is shown and edited.
 * @param {string} text - The block's raw text.
 * @param {number} index - The block's position in the note.
 * @returns {'meta'|'code'|'callout'|'table'|'line'}
 */
export function kindOf(text, index) {
  const lines = text.split('\n');
  if (index === 0 && lines.length > 1 && lines[0].trim() === '---' && lines[lines.length - 1].trim() === '---') {
    return 'meta';
  }
  if (lines.length > 1 && lines[0].trim().startsWith('```')) {
    return 'code';
  }
  if (lines[0].startsWith('>')) {
    return 'callout';
  }
  if (lines.length > 1 && lines[0].trim().startsWith('|') && SEPARATOR.test(lines[1])) {
    return 'table';
  }
  return 'line';
}

/**
 * Works out what the next line should start with after Enter on a list item.
 * @param {string} line - The line Enter was pressed on.
 * @returns {{prefix: string}|null}
 */
export function continuation(line) {
  const match = line.match(LIST_PATTERN);
  if (!match) {
    return null;
  }
  if (match[2]) return { prefix: match[1] + match[2] + ' [ ] ' };
  if (match[3]) return { prefix: match[1] + match[3] + ' ' };
  return { prefix: match[1] + (Number(match[4]) + 1) + '. ' };
}

function shouldPair(ch, before, next) {
  const previous = before.slice(-1);
  if (next && /[A-Za-z0-9]/.test(next)) return false;
  if (ch === '*') return before.trim() !== '' && previous !== '*';
  if (ch === '_' || ch === '~') return !/[A-Za-z0-9]/.test(previous) && previous !== ch;
  if (ch === '"') return !/[A-Za-z0-9]/.test(previous);
  if (ch === '`') return !/[A-Za-z0-9`]/.test(previous);
  return true;
}

function findChange(oldText, newText, selectionStart, insertion) {
  const order = insertion ? [selectionStart, selectionStart - 1] : [selectionStart - 1, selectionStart];
  return order.find(at => {
    if (at < 0 || newText.slice(0, at) !== oldText.slice(0, at)) return false;
    return insertion
      ? newText.slice(at + 1) === oldText.slice(at)
      : newText.slice(at) === oldText.slice(at + 1);
  });
}

/**
 * Closes brackets and markdown marks as you type and leaves the caret between them,
 * types over a closing mark, turns *|* into **|**, and deletes empty pairs.
 * @param {string} oldText - Block text before the keystroke.
 * @param {string} newText - Block text after the keystroke.
 * @param {number} selectionStart - Caret position reported by the input.
 * @param {number} justPairedAt - Caret position right after the last auto-inserted pair, or -1.
 * @returns {{text: string, caret: number, paired: boolean}|null} Replacement, or null to accept as typed.
 */
export function applyTyping(oldText, newText, selectionStart, justPairedAt) {
  if (newText.length === oldText.length + 1) {
    const at = findChange(oldText, newText, selectionStart, true);
    if (at === undefined) return null;
    const ch = newText[at];
    const before = oldText.slice(0, at);
    const next = oldText[at];
    const rest = oldText.slice(at);
    if ('*_~'.includes(ch)) {
      if (justPairedAt === at && before.slice(-1) === ch && next === ch) {
        return { text: before + ch + ch + rest, caret: at + 1, paired: true }; // *|* then * gives **|**
      }
      if (before.slice(-1) === ch && before.slice(0, -1).trim() === '' && next !== ch) {
        return { text: before + ch + ch + ch + rest, caret: at + 1, paired: true }; // line start: ** gives **|**
      }
    }
    if (CLOSERS.includes(ch) && next === ch) {
      return { text: oldText, caret: at + 1, paired: false };
    }
    if (PAIRS[ch] && shouldPair(ch, before, next)) {
      return { text: before + ch + PAIRS[ch] + rest, caret: at + 1, paired: true };
    }
    return null;
  }
  if (newText.length === oldText.length - 1) {
    const at = findChange(oldText, newText, selectionStart, false);
    if (at !== undefined && PAIRS[oldText[at]] && oldText[at + 1] === PAIRS[oldText[at]]) {
      return { text: oldText.slice(0, at) + oldText.slice(at + 2), caret: at, paired: false };
    }
  }
  return null;
}
