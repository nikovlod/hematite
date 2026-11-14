// Reads and writes the YAML "properties" block at the top of a note.
// Properties you don't touch keep their original lines, so comments and formatting survive.
const KEY_LINE = /^([^\s#:][^:]*?):(?:\s+(.*)|\s*)$/;

const unquote = value => {
  const text = value.trim();
  const match = text.match(/^(["'])(.*)\1$/);
  return match ? match[2].replace(/\\"/g, '"') : text;
};

const quoteIfNeeded = value => {
  if (value === '') return '';
  const risky = /^[\s[\]{}#&*!|>'"%@`-]|: |\s#|\s$/.test(value);
  return risky ? '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"' : value;
};

function toProperty(block) {
  const base = { key: block.key || '', raw: block.lines, dirty: false };
  if (block.key === null) return Object.assign(base, { kind: 'raw' });
  const rest = block.lines.slice(1).filter(line => line.trim() !== '');
  const first = block.first;
  if (first === '' && rest.length > 0 && rest.every(line => /^\s*-\s+/.test(line) && !/^\s*-\s+[^\s:]+:\s/.test(line))) {
    return Object.assign(base, { kind: 'list', value: rest.map(line => unquote(line.replace(/^\s*-\s+/, ''))) });
  }
  if (rest.length > 0) return Object.assign(base, { kind: 'raw' });
  if (first.startsWith('[') && first.endsWith(']')) {
    const inner = first.slice(1, -1).trim();
    return Object.assign(base, { kind: 'list', value: inner === '' ? [] : inner.split(',').map(unquote) });
  }
  if (/^(true|false)$/i.test(first)) return Object.assign(base, { kind: 'bool', value: first.toLowerCase() === 'true' });
  return Object.assign(base, { kind: 'text', value: unquote(first) });
}

/**
 * Lists a note's properties.
 * @param {string} text - Full note text.
 * @returns {Array<{key: string, kind: string, value: *, raw: string[]|null, dirty: boolean}>}
 */
export function parseProperties(text) {
  const lines = text.split('\n');
  if (lines[0].trim() !== '---') return [];
  const close = lines.slice(1).findIndex(line => line.trim() === '---');
  if (close === -1) return [];
  const blocks = [];
  lines.slice(1, close + 1).forEach(line => {
    const match = /^\s/.test(line) ? null : line.match(KEY_LINE);
    if (match) blocks.push({ key: match[1].trim(), first: (match[2] || '').trim(), lines: [line] });
    else if (blocks.length > 0) blocks[blocks.length - 1].lines.push(line);
    else blocks.push({ key: null, first: '', lines: [line] });
  });
  return blocks.map(toProperty);
}

/**
 * Turns properties back into YAML lines (without the --- fences).
 * @param {Array} props - Properties from parseProperties, possibly edited.
 * @returns {string[]}
 */
export function serializeProperties(props) {
  const out = [];
  props.forEach(prop => {
    if (!prop.dirty && prop.raw) {
      prop.raw.forEach(line => out.push(line));
      return;
    }
    const key = prop.key.trim();
    if (!key) return;
    if (prop.kind === 'list') {
      out.push(key + ':');
      prop.value.forEach(item => out.push('  - ' + quoteIfNeeded(item)));
    } else if (prop.kind === 'bool') {
      out.push(key + ': ' + (prop.value ? 'true' : 'false'));
    } else {
      out.push((key + ': ' + quoteIfNeeded(prop.value)).trimEnd());
    }
  });
  return out;
}

export function blankProperty(key) {
  const isList = /^(tags?|aliases|cssclasses)$/i.test(key);
  return { key, kind: isList ? 'list' : 'text', value: isList ? [] : '', raw: null, dirty: true };
}

/** Changes a property's type, keeping its value where that makes sense. */
export function changeKind(prop, kind) {
  const asText = prop.kind === 'list' ? prop.value.join(', ') : prop.kind === 'bool' ? String(prop.value) : prop.value;
  if (kind === 'list') return { kind, value: asText === '' || prop.kind === 'bool' ? [] : asText.split(/,\s*/).filter(Boolean) };
  if (kind === 'bool') return { kind, value: /^(true|yes|1)$/i.test(asText) };
  return { kind, value: prop.kind === 'bool' ? '' : asText };
}
