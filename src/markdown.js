const TAG_PATTERN = /(?:^|\s)#([A-Za-z][\w/-]*)/g;

/**
 * Splits a note into its YAML properties and the markdown body.
 * @param {string} text - Full note text.
 * @returns {{properties: Array<{key: string, value: string}>, body: string}}
 */
export function parseFrontmatter(text) {
  const lines = text.split('\n');
  if (lines[0].trim() !== '---') {
    return { properties: [], body: text };
  }
  const end = lines.slice(1).findIndex(line => line.trim() === '---');
  if (end === -1) {
    return { properties: [], body: text };
  }
  const properties = [];
  let current = null;
  lines.slice(1, end + 1).forEach(line => {
    const item = line.match(/^\s+-\s+(.*)$/);
    const pair = line.match(/^([A-Za-z0-9_ -]+):\s*(.*)$/);
    if (item && current) {
      current.value = current.value ? current.value + ', ' + item[1].trim() : item[1].trim();
    } else if (pair) {
      current = { key: pair[1].trim(), value: pair[2].trim() };
      properties.push(current);
    }
  });
  properties.forEach(property => {
    property.value = property.value.replace(/^\[|\]$/g, '');
  });
  return { properties, body: lines.slice(end + 2).join('\n') };
}

/**
 * Collects tags from the `tags` property and from inline #tags.
 * @param {string} text - Full note text.
 * @returns {Set<string>} Lowercase tags without the leading #.
 */
export function extractTags(text) {
  const { properties, body } = parseFrontmatter(text);
  const tags = new Set();
  properties.filter(property => /^tags?$/i.test(property.key)).forEach(property => {
    property.value.split(/[,\s]+/).filter(Boolean).forEach(tag => tags.add(tag.replace(/^#/, '').toLowerCase()));
  });
  for (const match of body.matchAll(TAG_PATTERN)) {
    tags.add(match[1].toLowerCase());
  }
  return tags;
}
