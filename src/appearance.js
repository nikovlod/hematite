import { colors } from './theme';

export const DEFAULT_SYNTAX = {
  heading1: colors.accent,
  heading2: colors.accent,
  heading3: colors.accent,
  heading4: colors.accent,
  heading5: colors.accent,
  heading6: colors.accent,
  bold: colors.text,
  italic: colors.text,
  highlight: '#5A5230',
  code: '#C9A58B',
  link: colors.accent,
  tag: '#9DB89A',
  strike: colors.muted
};

export const SYNTAX_LABELS = [
  { key: 'heading1', label: 'Heading 1', sample: 'Heading 1' },
  { key: 'heading2', label: 'Heading 2', sample: 'Heading 2' },
  { key: 'heading3', label: 'Heading 3', sample: 'Heading 3' },
  { key: 'heading4', label: 'Heading 4', sample: 'Heading 4' },
  { key: 'heading5', label: 'Heading 5', sample: 'Heading 5' },
  { key: 'heading6', label: 'Heading 6', sample: 'Heading 6' },
  { key: 'bold', label: 'Bold', sample: 'Bold text' },
  { key: 'italic', label: 'Italic', sample: 'Italic text' },
  { key: 'highlight', label: 'Highlight (background)', sample: 'Highlighted text' },
  { key: 'code', label: 'Code', sample: 'inline code' },
  { key: 'link', label: 'Links', sample: 'Wiki link' },
  { key: 'tag', label: 'Tags', sample: '#tag' },
  { key: 'strike', label: 'Strikethrough', sample: 'Struck text' }
];

export const SWATCHES = [
  '#DCDAD6', '#F2F2F2', '#8A9099', '#8FA6BF', '#6FC2C0', '#9DB89A', '#E0B84D',
  '#E6935A', '#B4472E', '#D98BA5', '#A98BD9', '#C9A58B', '#5A5230', '#3D4E63'
];

let current = Object.assign({}, DEFAULT_SYNTAX);

/**
 * Sets the syntax colours the editor uses. Anything not overridden keeps its default.
 * @param {object} overrides - Map of syntax key to hex colour.
 */
export function applySyntax(overrides) {
  const saved = overrides || {};
  const legacy = {};
  if (saved.heading) {
    // An older single "heading" colour applies to all six levels until they are set separately.
    for (let level = 1; level <= 6; level += 1) {
      legacy['heading' + level] = saved.heading;
    }
  }
  current = Object.assign({}, DEFAULT_SYNTAX, legacy, saved);
}

export function syntax() {
  return current;
}

// How rendered tables look. Sizes are in px; maxWidth is a percentage of the screen width.
export const DEFAULT_TABLES = {
  maxWidth: 55,
  fontSize: 14,
  padY: 4,
  padX: 10,
  borders: true,
  striped: false,
  boldHeader: true,
  headerBg: '#212428',
  borderColor: '#2E3238'
};

let currentTables = Object.assign({}, DEFAULT_TABLES);

export function applyTables(overrides) {
  currentTables = Object.assign({}, DEFAULT_TABLES, overrides);
}

export function tables() {
  return currentTables;
}
