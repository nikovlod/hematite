// Moving and re-levelling headings together with everything beneath them.
// `headings` comes from extractOutline: [{ level, title, line }], `line` counted from 0.

// Index of the last heading inside a heading's section (the heading itself when it has no sub-headings).
function lastInSection(headings, index) {
  let last = index;
  while (last + 1 < headings.length && headings[last + 1].level > headings[index].level) last += 1;
  return last;
}

/**
 * Works out where a dragged heading lands and at which level.
 * A "gap" is a position between headings: gap n means "just before headings[n]", and
 * gap headings.length means "after the last heading". Dropping inside the heading's own section puts it
 * back where it was.
 * The level can change by `shift` steps (dragging sideways), but never deeper than one level below the
 * heading it ends up under, never past H6 for its deepest sub-heading, and never above H1.
 * @param {Array<{level: number}>} headings - The note's headings.
 * @param {number} index - Index of the heading being dragged.
 * @param {number} gap - Where it is dropped.
 * @param {number} shift - Level change from dragging sideways (negative is further out).
 * @returns {{target: number, level: number, depth: number, same: boolean}}
 */
export function planDrop(headings, index, gap, shift) {
  const last = lastInSection(headings, index);
  const target = gap > index && gap <= last + 1 ? index : gap;
  const level = headings[index].level;
  if (target === index && shift === 0) {
    return { target, level, depth: -1, same: true };
  }
  const deepest = Math.max(...headings.slice(index, last + 1).map(heading => heading.level));
  const above = target - 1;
  const cap = Math.min(above >= 0 ? headings[above].level + 1 : level, 6 - (deepest - level));
  const next = Math.max(1, Math.min(level + shift, cap));

  // Nesting depth the heading will have, counted the way the outline list indents it.
  const stack = [];
  for (let i = 0; i <= above; i += 1) {
    if (i >= index && i <= last) continue;
    while (stack.length > 0 && stack[stack.length - 1] >= headings[i].level) stack.pop();
    stack.push(headings[i].level);
  }
  while (stack.length > 0 && stack[stack.length - 1] >= next) stack.pop();
  return { target, level: next, depth: stack.length, same: target === index && next === level };
}

/**
 * Moves a heading (with everything beneath it) to a new position and level.
 * @param {string} text - The note text.
 * @param {Array<{level: number, line: number}>} headings - extractOutline(text).
 * @param {number} index - Index of the heading being moved.
 * @param {number} gap - Where it is dropped (see planDrop).
 * @param {number} shift - Level change (see planDrop).
 * @returns {string|null} The new text, or null when nothing would change.
 */
export function dropHeading(text, headings, index, gap, shift) {
  const plan = planDrop(headings, index, gap, shift);
  if (plan.same) return null;
  const lines = text.split('\n');
  const endsWithNewline = lines.length > 1 && lines[lines.length - 1] === '';
  if (endsWithNewline) lines.pop();

  const last = lastInSection(headings, index);
  const start = headings[index].line;
  const end = last + 1 < headings.length ? headings[last + 1].line : lines.length;
  const delta = plan.level - headings[index].level;
  if (delta !== 0) {
    for (let i = index; i <= last; i += 1) {
      lines[headings[i].line] = lines[headings[i].line].replace(/^#{1,6}/, '#'.repeat(headings[i].level + delta));
    }
  }
  const section = lines.slice(start, end);
  const rest = lines.slice(0, start).concat(lines.slice(end));
  let at;
  if (plan.target === index) {
    at = start;
  } else if (plan.target >= headings.length) {
    at = rest.length;
  } else {
    const line = headings[plan.target].line;
    at = line > start ? line - (end - start) : line;
  }
  return rest.slice(0, at).concat(section, rest.slice(at)).join('\n') + (endsWithNewline ? '\n' : '');
}
