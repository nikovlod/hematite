// Moving and re-levelling headings together with everything beneath them.
// `headings` comes from extractOutline: [{ level, title, line }], `line` counted from 0.

function sectionEnd(headings, index, totalLines) {
  for (let next = index + 1; next < headings.length; next += 1) {
    if (headings[next].level <= headings[index].level) return headings[next].line;
  }
  return totalLines;
}

function previousSibling(headings, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (headings[i].level < headings[index].level) return -1;
    if (headings[i].level === headings[index].level) return i;
  }
  return -1;
}

function nextSibling(headings, index, totalLines) {
  const end = sectionEnd(headings, index, totalLines);
  const next = headings.findIndex(heading => heading.line === end);
  return next !== -1 && headings[next].level === headings[index].level ? next : -1;
}

function deepestLevel(headings, start, end) {
  return Math.max(...headings.filter(heading => heading.line >= start && heading.line < end).map(heading => heading.level));
}

/**
 * Which moves are possible for a heading.
 * @returns {{up: boolean, down: boolean, left: boolean, right: boolean}}
 */
export function outlineActions(totalLines, headings, index) {
  const end = sectionEnd(headings, index, totalLines);
  const hasPrevious = previousSibling(headings, index) !== -1;
  return {
    up: hasPrevious,
    down: nextSibling(headings, index, totalLines) !== -1,
    left: headings[index].level > 1,
    right: hasPrevious && deepestLevel(headings, headings[index].line, end) < 6
  };
}

/**
 * Applies a move and returns the new note text, or null when the move is not possible.
 * up and down swap the section with its neighbour at the same level; left and right change the
 * level of the heading and every heading beneath it (so it moves out of, or into, the section above).
 */
export function moveHeading(text, headings, index, action) {
  const lines = text.split('\n');
  const total = lines.length;
  const can = outlineActions(total, headings, index);
  if (!can[action]) return null;
  const start = headings[index].line;
  const end = sectionEnd(headings, index, total);
  if (action === 'up') {
    const before = headings[previousSibling(headings, index)].line;
    return lines.slice(0, before).concat(lines.slice(start, end), lines.slice(before, start), lines.slice(end)).join('\n');
  }
  if (action === 'down') {
    const neighbour = nextSibling(headings, index, total);
    const neighbourEnd = sectionEnd(headings, neighbour, total);
    return lines.slice(0, start).concat(lines.slice(end, neighbourEnd), lines.slice(start, end), lines.slice(neighbourEnd)).join('\n');
  }
  const delta = action === 'left' ? -1 : 1;
  headings.filter(heading => heading.line >= start && heading.line < end).forEach(heading => {
    lines[heading.line] = lines[heading.line].replace(/^#{1,6}/, '#'.repeat(heading.level + delta));
  });
  return lines.join('\n');
}
