import { EditorState, EditorSelection, StateEffect, StateField, Prec, Compartment, Transaction } from '@codemirror/state';
import { EditorView, Decoration, ViewPlugin, WidgetType, keymap } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, undo, redo, indentMore, indentLess } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import katex from 'katex';
import { openTableEditor } from './tableeditor.js';
import { parseFlow, fillPositions, flowSvg, openFlowEditor } from './flowchart.js';
import { autocompletion, closeBrackets, closeBracketsKeymap, startCompletion } from '@codemirror/autocomplete';
import {
  search, SearchQuery, setSearchQuery, getSearchQuery, openSearchPanel, closeSearchPanel, searchPanelOpen,
  findNext, findPrevious, replaceNext, replaceAll
} from '@codemirror/search';

const post = message => window.ReactNativeWebView.postMessage(JSON.stringify(message));
const refresh = StateEffect.define();
const editable = new Compartment();
const imageCache = new Map();
const pendingImages = new Map();
const FLOW_FENCE = /^```[ \t]*mermaid[^\n]*\n(\s*(?:flowchart|graph)\b[\s\S]*?)\n?```[ \t]*$/;
const FLOW_STARTER = 'flowchart TD\n  A["Start"] --> B["Next step"]';
const IMAGE_LINE = /^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$|^!\[[^\]]*\]\(([^)]+)\)\s*$/;
let fileNames = [];
let readOnly = false;
let editorFocused = false;
let imageCounter = 0;
let jumpHighlight = false;
const DEFAULT_KEYS = ['tags', 'aliases', 'cssclasses', 'created', 'modified', 'date', 'title', 'author', 'status', 'type', 'source', 'url', 'description'];
let vocab = { tags: [], keys: DEFAULT_KEYS, values: {} };
const mergeKeys = keys => Array.from(new Set(keys.concat(DEFAULT_KEYS)));
const NO_FOCUS = new Set(['blur', 'replaceDoc', 'setProperties', 'flowchart', 'goto', 'gotoMatch', 'find', 'findNext', 'findPrev', 'findClose', 'replaceOne', 'replaceAll']);

// ---------- which lines show their markdown marks ----------
function activeLines(state) {
  const lines = new Set();
  if (readOnly || !editorFocused) return lines;
  for (const range of state.selection.ranges) {
    const last = state.doc.lineAt(range.to).number;
    for (let n = state.doc.lineAt(range.from).number; n <= last; n += 1) lines.add(n);
  }
  return lines;
}

function touches(doc, active, from, to) {
  const last = doc.lineAt(Math.min(to, doc.length)).number;
  for (let n = doc.lineAt(from).number; n <= last; n += 1) {
    if (active.has(n)) return true;
  }
  return false;
}

// ---------- widgets ----------
class TextWidget extends WidgetType {
  constructor(text, cls) { super(); this.text = text; this.cls = cls; }
  eq(other) { return other.text === this.text && other.cls === this.cls; }
  toDOM() { const span = document.createElement('span'); span.className = this.cls; span.textContent = this.text; return span; }
}

class RuleWidget extends WidgetType {
  toDOM() { const rule = document.createElement('span'); rule.className = 'cm-rule'; return rule; }
}

class CheckWidget extends WidgetType {
  constructor(checked, from) { super(); this.checked = checked; this.from = from; }
  eq(other) { return other.checked === this.checked && other.from === this.from; }
  toDOM(view) {
    const box = document.createElement('span');
    box.className = 'cm-check';
    box.textContent = this.checked ? '☑' : '☐';
    box.addEventListener('mousedown', event => {
      event.preventDefault();
      view.dispatch({ changes: { from: this.from, to: this.from + 3, insert: this.checked ? '[ ]' : '[x]' } });
    });
    return box;
  }
}

function loadImage(path, img) {
  if (imageCache.has(path)) { img.src = imageCache.get(path); return; }
  imageCounter += 1;
  pendingImages.set(imageCounter, { img, path });
  post({ type: 'image', id: imageCounter, path });
}

window.__image = (id, uri) => {
  const entry = pendingImages.get(id);
  if (!entry) return;
  pendingImages.delete(id);
  if (uri) {
    imageCache.set(entry.path, uri);
    entry.img.src = uri;
  } else {
    const missing = document.createElement('span');
    missing.className = 'cm-missing';
    missing.textContent = 'Missing image: ' + entry.path;
    entry.img.replaceWith(missing);
  }
};

function distance(touchList) {
  return Math.hypot(touchList[0].clientX - touchList[1].clientX, touchList[0].clientY - touchList[1].clientY);
}

// Full-screen viewer: pinch to zoom, drag when zoomed, double-tap to toggle.
function openZoom(src) {
  const overlay = document.createElement('div');
  overlay.className = 'zoom';
  const img = document.createElement('img');
  img.src = src;
  const close = document.createElement('button');
  close.className = 'zoom-close';
  close.textContent = '✕';
  close.addEventListener('click', () => overlay.remove());
  overlay.append(img, close);
  let scale = 1, x = 0, y = 0, startDistance = 0, startScale = 1, pan = null, lastTap = 0;
  const apply = () => { img.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'; };
  overlay.addEventListener('touchstart', event => {
    if (event.touches.length === 2) {
      startDistance = distance(event.touches);
      startScale = scale;
    } else if (event.touches.length === 1) {
      pan = { x: event.touches[0].clientX - x, y: event.touches[0].clientY - y };
      const now = Date.now();
      if (now - lastTap < 300) { scale = scale > 1 ? 1 : 2.5; x = 0; y = 0; apply(); }
      lastTap = now;
    }
  }, { passive: false });
  overlay.addEventListener('touchmove', event => {
    event.preventDefault();
    if (event.touches.length === 2 && startDistance) {
      scale = Math.min(6, Math.max(1, startScale * distance(event.touches) / startDistance));
    } else if (scale > 1 && pan && event.touches.length === 1) {
      x = event.touches[0].clientX - pan.x;
      y = event.touches[0].clientY - pan.y;
    }
    apply();
  }, { passive: false });
  overlay.addEventListener('touchend', () => {
    startDistance = 0;
    if (scale <= 1) { x = 0; y = 0; apply(); }
  });
  document.body.append(overlay);
}

class ImageWidget extends WidgetType {
  constructor(path, from) { super(); this.path = path; this.from = from; }
  eq(other) { return other.path === this.path && other.from === this.from; }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-image';
    const img = document.createElement('img');
    img.addEventListener('load', () => view.requestMeasure());
    img.addEventListener('click', () => img.src && openZoom(img.src));
    const edit = document.createElement('button');
    edit.className = 'cm-image-edit';
    edit.textContent = '</>';
    edit.addEventListener('mousedown', event => {
      event.preventDefault();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    if (/^https?:\/\//i.test(this.path)) {
      img.src = this.path; // a web image loads straight from its address
      img.addEventListener('error', () => {
        const failed = document.createElement('span');
        failed.className = 'cm-missing';
        failed.textContent = 'Could not load image: ' + this.path;
        img.replaceWith(failed);
      });
    } else {
      loadImage(this.path, img);
    }
    wrap.append(img, edit);
    return wrap;
  }
}

const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function renderMath(tex) {
  try {
    return '<span class="cm-math">' + katex.renderToString(tex, { displayMode: false, throwOnError: false, output: 'html', strict: 'ignore' }) + '</span>';
  } catch (error) {
    return escapeHtml(tex);
  }
}

// Turns the markdown inside a table cell into HTML: bold, italic, code, highlight, links, tags and math.
function inlineHtml(text) {
  const kept = [];
  const keep = html => { kept.push(html); return '\u0000' + (kept.length - 1) + '\u0000'; };
  let out = text
    .replace(/\\\|/g, '|')
    .replace(/(?<![\\$\w])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?![\d$])/g, (match, tex) => keep(renderMath(tex)))
    .replace(/`([^`\n]+)`/g, (match, code) => keep('<code class="cm-icode">' + escapeHtml(code) + '</code>'));
  out = escapeHtml(out)
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong class="cm-strong">$1</strong>')
    .replace(/~~([^~\n]+)~~/g, '<s class="cm-strike">$1</s>')
    .replace(/==([^=\n]+)==/g, '<mark class="cm-highlight">$1</mark>')
    .replace(/(?<![*\w])\*([^*\n]+)\*(?!\*)/g, '<em class="cm-em">$1</em>')
    .replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g, (match, target, alias) => '<a class="cm-wikilink" data-target="' + target + '">' + (alias || target) + '</a>')
    .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, (match, label, url) => keep('<a class="cm-link" data-url="' + url + '">' + label + '</a>'))
    .replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)])/g, '$1<a class="cm-link" data-url="$2">$2</a>')
    .replace(/(^|\s)(#[A-Za-z][\w/-]*)/g, '$1<span class="cm-tag">$2</span>');
  return out.replace(/\u0000(\d+)\u0000/g, (match, index) => kept[Number(index)]);
}

const splitCells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/);

class TableWidget extends WidgetType {
  constructor(text, from, to) { super(); this.text = text; this.from = from; this.to = to; }
  eq(other) { return other.text === this.text && other.from === this.from && other.to === this.to; }
  toDOM(view) {
    const lines = this.text.split('\n');
    const aligns = splitCells(lines[1] || '').map(cell => {
      const spec = cell.trim();
      if (/^:-+:$/.test(spec)) return 'center';
      return /-:$/.test(spec) ? 'right' : 'left';
    });
    const table = document.createElement('table');
    lines.filter((line, index) => index !== 1).forEach((line, index) => {
      const row = table.insertRow();
      splitCells(line).forEach((cell, column) => {
        const element = document.createElement(index === 0 ? 'th' : 'td');
        element.innerHTML = inlineHtml(cell.trim());
        element.style.textAlign = aligns[column] || 'left';
        row.appendChild(element);
      });
    });
    const scroller = document.createElement('div');
    scroller.className = 'cm-table';
    scroller.appendChild(table);
    const raw = document.createElement('button');
    raw.className = 'cm-flow-raw';
    raw.textContent = '</>';
    raw.addEventListener('click', event => {
      event.stopPropagation();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    const outer = document.createElement('div');
    outer.className = 'cm-tablewrap';
    outer.append(scroller, raw);
    // Links and tags in a cell work as in the text; tapping the table opens the grid editor.
    outer.addEventListener('mousedown', event => {
      event.preventDefault();
      if (event.target === raw) return;
      const link = event.target.closest && event.target.closest('.cm-wikilink');
      const tag = event.target.closest && event.target.closest('.cm-tag');
      const web = event.target.closest && event.target.closest('[data-url]');
      if (link) { openTarget({ type: 'openLink', target: link.dataset.target }); return; }
      if (tag) { openTarget({ type: 'openTag', tag: tag.textContent.slice(1) }); return; }
      if (web) { openTarget({ type: 'openUrl', url: web.dataset.url }); return; }
      openTableEditor(this.text, next => view.dispatch({ changes: { from: this.from, to: this.to, insert: next } }));
    });
    return outer;
  }
}

// ---------- properties (the --- block at the top) shown as a table ----------
function frontmatterRange(state) {
  const { doc } = state;
  if (doc.lines < 2 || doc.line(1).text.trim() !== '---') return null;
  for (let n = 2; n <= Math.min(doc.lines, 300); n += 1) {
    const text = doc.line(n).text;
    if (text.trim() === '---') return { to: doc.line(n).to, last: n };
    if (n === 2 && text.trim() !== '' && !/^[^\s#:][^:]*:(\s|$)/.test(text)) return null; // not a properties block
  }
  return null;
}

function parseProps(text) {
  const strip = value => value.trim().replace(/^(["'])(.*)\1$/, '$2');
  const blocks = [];
  text.split('\n').slice(1, -1).forEach(line => {
    const match = /^\s/.test(line) ? null : line.match(/^([^\s#:][^:]*?):(?:\s+(.*)|\s*)$/);
    if (match) blocks.push({ key: match[1].trim(), first: (match[2] || '').trim(), rest: [] });
    else if (blocks.length > 0 && line.trim() !== '') blocks[blocks.length - 1].rest.push(line);
  });
  return blocks.map(block => {
    let list = null;
    if (block.first === '' && block.rest.length > 0 && block.rest.every(line => /^\s*-\s+/.test(line))) {
      list = block.rest.map(line => strip(line.replace(/^\s*-\s+/, '')));
    } else if (/^\[.*\]$/.test(block.first)) {
      list = block.first.slice(1, -1).split(',').map(strip).filter(Boolean);
    }
    return { key: block.key, list, value: block.rest.length > 0 && !list ? '…' : strip(block.first) };
  });
}

class PropertiesWidget extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(other) { return other.text === this.text; }
  toDOM(view) {
    const rows = parseProps(this.text);
    if (rows.length === 0) rows.push({ key: 'Properties', list: null, value: '' });
    const table = document.createElement('table');
    rows.forEach(row => {
      const tr = table.insertRow();
      const th = document.createElement('th');
      th.textContent = row.key;
      tr.appendChild(th);
      const td = tr.insertCell();
      const isTags = /^tags?$/i.test(row.key);
      if (row.list) {
        td.innerHTML = row.list.map(item => '<span class="cm-chip' + (isTags ? ' cm-tag' : '') + '">' + (isTags ? '#' : '') + escapeHtml(item) + '</span>').join('');
      } else if (/^(true|false)$/i.test(row.value)) {
        td.textContent = row.value.toLowerCase() === 'true' ? '☑' : '☐';
      } else {
        td.innerHTML = row.value ? inlineHtml(row.value) : '<span class="cm-missing">—</span>';
      }
    });
    const wrap = document.createElement('div');
    wrap.className = 'cm-props';
    wrap.appendChild(table);
    const raw = document.createElement('button');
    raw.className = 'cm-flow-raw';
    raw.textContent = '</>';
    raw.addEventListener('click', event => {
      event.stopPropagation();
      view.dispatch({ selection: { anchor: view.state.doc.line(2).from } });
      view.focus();
    });
    wrap.appendChild(raw);
    // Tags and links work as in the text; tapping anywhere else opens the properties form.
    wrap.addEventListener('mousedown', event => {
      event.preventDefault();
      const tag = event.target.closest && event.target.closest('.cm-tag');
      const link = event.target.closest && event.target.closest('.cm-wikilink');
      const web = event.target.closest && event.target.closest('[data-url]');
      if (event.target === raw) return;
      if (tag) openTarget({ type: 'openTag', tag: tag.textContent.replace(/^#+/, '').trim() });
      else if (link) openTarget({ type: 'openLink', target: link.dataset.target });
      else if (web) openTarget({ type: 'openUrl', url: web.dataset.url });
      else openTarget({ type: 'editProperties' });
    });
    return wrap;
  }
}

// LaTeX drawn by KaTeX. Tap it to edit the raw text.
class MathWidget extends WidgetType {
  constructor(tex, display, from) { super(); this.tex = tex; this.display = display; this.from = from; }
  eq(other) { return other.tex === this.tex && other.display === this.display && other.from === this.from; }
  toDOM(view) {
    const el = document.createElement(this.display ? 'div' : 'span');
    el.className = this.display ? 'cm-math cm-math-block' : 'cm-math';
    try {
      el.innerHTML = katex.renderToString(this.tex, { displayMode: this.display, throwOnError: false, output: 'html', strict: 'ignore' });
    } catch (error) {
      el.textContent = this.tex;
      el.classList.add('cm-math-error');
    }
    el.addEventListener('mousedown', event => {
      event.preventDefault();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    return el;
  }
}

// A flowchart drawn from its Mermaid text. Tap it to edit with boxes and arrows; </> shows the text.
class FlowWidget extends WidgetType {
  constructor(src, from, to) { super(); this.src = src; this.from = from; this.to = to; }
  eq(other) { return other.src === this.src && other.from === this.from && other.to === this.to; }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-flow';
    const flow = parseFlow(this.src);
    fillPositions(flow);
    wrap.appendChild(flowSvg(flow));
    const raw = document.createElement('button');
    raw.className = 'cm-flow-raw';
    raw.textContent = '</>';
    raw.addEventListener('click', event => {
      event.stopPropagation();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    wrap.appendChild(raw);
    wrap.addEventListener('click', () => {
      openFlowEditor(this.src, next => {
        view.dispatch({ changes: { from: this.from, to: this.to, insert: '```mermaid\n' + next + '\n```' } });
      });
    });
    return wrap;
  }
}

// ---------- block widgets (images, tables, flowcharts) ----------
function buildBlocks(state) {
  const { doc } = state;
  const active = activeLines(state);
  const ranges = [];
  const fm = frontmatterRange(state);
  if (fm && !touches(doc, active, 0, fm.to)) {
    ranges.push(Decoration.replace({ widget: new PropertiesWidget(doc.sliceString(0, fm.to)), block: true }).range(0, fm.to));
  }
  for (let n = fm ? fm.last + 1 : 1; n <= doc.lines; n += 1) {
    const line = doc.line(n);
    if (line.text.charCodeAt(0) !== 33 || active.has(n)) continue; // only lines starting with "!"
    const match = line.text.match(IMAGE_LINE);
    if (match) {
      let path = match[1];
      if (!path) {
        path = match[2].trim().replace(/^<|>$/g, '').replace(/\s+"[^"]*"$/, '');
        if (!/^https?:\/\//i.test(path)) {
          try { path = decodeURIComponent(path); } catch (error) { /* keep the path as written */ }
        }
      }
      ranges.push(Decoration.replace({ widget: new ImageWidget(path, line.from), block: true }).range(line.from, line.to));
    }
  }
  const tree = ensureSyntaxTree(state, doc.length, 100) || syntaxTree(state);
  tree.iterate({
    enter: node => {
      if (node.name === 'FencedCode') {
        const match = doc.sliceString(node.from, node.to).match(FLOW_FENCE);
        if (match && !touches(doc, active, node.from, node.to)) {
          ranges.push(Decoration.replace({ widget: new FlowWidget(match[1], node.from, node.to), block: true }).range(node.from, node.to));
        }
        return false;
      }
      if (node.name !== 'Table') return undefined;
      if (!touches(doc, active, node.from, node.to)) {
        ranges.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(node.from, node.to), node.from, node.to), block: true }).range(node.from, node.to));
      }
      return false;
    }
  });
  // $$ display math $$ on one line or across several lines, skipped inside code fences.
  const fenced = [];
  tree.iterate({
    enter: node => {
      if (node.name === 'FencedCode') { fenced.push([node.from, node.to]); return false; }
      return undefined;
    }
  });
  for (let n = fm ? fm.last + 1 : 1; n <= doc.lines; n += 1) {
    const line = doc.line(n);
    const trimmed = line.text.trim();
    if (!trimmed.startsWith('$$') || fenced.some(([from, to]) => line.from >= from && line.from <= to)) continue;
    let last = n;
    const single = trimmed.match(/^\$\$(.+)\$\$$/);
    if (!single) {
      if (trimmed.slice(2).includes('$$')) continue;
      let close = n + 1;
      while (close <= doc.lines && close - n < 200 && !doc.line(close).text.trim().endsWith('$$')) close += 1;
      if (close > doc.lines || close - n >= 200) continue;
      last = close;
    }
    const parts = [];
    for (let m = n; m <= last; m += 1) parts.push(doc.line(m).text);
    const tex = single ? single[1] : parts.join('\n').trim().replace(/^\$\$/, '').replace(/\$\$$/, '').trim();
    const end = doc.line(last).to;
    if (!touches(doc, active, line.from, end)) {
      ranges.push(Decoration.replace({ widget: new MathWidget(tex, true, line.from), block: true }).range(line.from, end));
    }
    n = last;
  }
  return Decoration.set(ranges, true);
}

const blockField = StateField.define({
  create: state => buildBlocks(state),
  update: (value, tr) => (tr.docChanged || tr.selection || tr.effects.some(effect => effect.is(refresh)) ? buildBlocks(tr.state) : value),
  provide: field => EditorView.decorations.from(field)
});

// ---------- inline live preview ----------
const hide = Decoration.replace({});
const cap = word => word.charAt(0).toUpperCase() + word.slice(1);
const CALLOUT_ICONS = { note: '✎', abstract: '≡', info: 'ⓘ', todo: '☑', tip: '✦', success: '✓', question: '?', warning: '⚠', failure: '✕', danger: '✕', bug: '✱', example: '☰', quote: '❝' };
const CALLOUT_ALIASES = { summary: 'abstract', tldr: 'abstract', hint: 'tip', important: 'tip', check: 'success', done: 'success', help: 'question', faq: 'question', caution: 'warning', attention: 'warning', fail: 'failure', missing: 'failure', error: 'danger', cite: 'quote' };
const calloutKind = type => (CALLOUT_ICONS[type] ? type : CALLOUT_ALIASES[type] || 'note');

function buildInline(view) {
  const { state } = view;
  const { doc } = state;
  const active = activeLines(state);
  const out = [];
  const codeRanges = [];
  const fm = frontmatterRange(state);
  if (fm) {
    for (let n = 1; n <= fm.last; n += 1) out.push(Decoration.line({ class: 'cm-fm' }).range(doc.line(n).from));
  }
  const isActive = (from, to) => touches(doc, active, from, to);
  const line = pos => doc.lineAt(pos);

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: node => {
        const name = node.name;
        if (fm && name !== 'Document' && node.from < fm.to) return false; // properties are not markdown
        const parent = node.node.parent ? node.node.parent.name : '';
        if (/^ATXHeading[1-6]$/.test(name)) {
          out.push(Decoration.line({ class: 'cm-h cm-h' + name.slice(-1) }).range(line(node.from).from));
        } else if (name === 'HeaderMark') {
          if (!isActive(node.from, node.to)) {
            const end = doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            out.push(hide.range(node.from, end));
          }
        } else if (name === 'StrongEmphasis') {
          out.push(Decoration.mark({ class: 'cm-strong' }).range(node.from, node.to));
        } else if (name === 'Emphasis') {
          out.push(Decoration.mark({ class: 'cm-em' }).range(node.from, node.to));
        } else if (name === 'Strikethrough') {
          out.push(Decoration.mark({ class: 'cm-strike' }).range(node.from, node.to));
        } else if (name === 'InlineCode') {
          out.push(Decoration.mark({ class: 'cm-icode' }).range(node.from, node.to));
          codeRanges.push([node.from, node.to]);
        } else if (name === 'EmphasisMark' || name === 'StrikethroughMark' || (name === 'CodeMark' && parent === 'InlineCode')) {
          if (!isActive(node.from, node.to)) out.push(hide.range(node.from, node.to));
        } else if (name === 'Link') {
          out.push(Decoration.mark({ class: 'cm-link' }).range(node.from, node.to));
        } else if ((name === 'LinkMark' || name === 'URL') && parent === 'Link') {
          if (!isActive(node.from, node.to)) out.push(hide.range(node.from, node.to));
        } else if (name === 'FencedCode') {
          codeRanges.push([node.from, node.to]);
          for (let n = line(node.from).number; n <= line(node.to).number; n += 1) {
            out.push(Decoration.line({ class: 'cm-codeblock' }).range(doc.line(n).from));
          }
        } else if (name === 'Blockquote') {
          const first = line(node.from);
          const last = line(node.to);
          const callout = first.text.match(/^>\s*\[!(\w+)\][+-]?\s*(.*)$/);
          const kind = callout ? calloutKind(callout[1].toLowerCase()) : null;
          for (let n = first.number; n <= last.number; n += 1) {
            const cls = callout
              ? 'cm-callout cm-callout-' + kind + (n === first.number ? ' cm-callout-head' : '') + (n === last.number ? ' cm-callout-last' : '')
              : 'cm-quote';
            out.push(Decoration.line({ class: cls }).range(doc.line(n).from));
          }
          if (callout && !isActive(first.from, first.to)) {
            const tokenFrom = first.from + first.text.indexOf('[!');
            let tokenTo = tokenFrom + callout[1].length + 3;
            const fold = doc.sliceString(tokenTo, tokenTo + 1);
            if (fold === '+' || fold === '-') tokenTo += 1;
            const hasTitle = callout[2] !== '';
            // The icon (and the type name when there is no title) replaces the [!type] marker.
            const label = CALLOUT_ICONS[kind] + (hasTitle ? '  ' : '  ' + cap(callout[1]));
            const end = hasTitle ? Math.min(tokenTo + 1, first.to) : tokenTo;
            out.push(Decoration.replace({ widget: new TextWidget(label, 'cm-callout-label') }).range(tokenFrom, end));
          }
        } else if (name === 'QuoteMark') {
          if (!isActive(node.from, node.to)) {
            const end = doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            out.push(hide.range(node.from, end));
          }
        } else if (name === 'ListMark') {
          // The indent of a nested item is drawn as padding, so its leading spaces are hidden.
          const markLine = line(node.from);
          if (node.from > markLine.from && !isActive(node.from, node.to) && /^\s+$/.test(doc.sliceString(markLine.from, node.from))) {
            out.push(hide.range(markLine.from, node.from));
          }
          const mark = doc.sliceString(node.from, node.to);
          const isBullet = '-*+'.includes(mark) && node.node.parent && node.node.parent.parent && node.node.parent.parent.name === 'BulletList';
          if (!isActive(node.from, node.to)) {
            // The marker and the space after it become one fixed-width block, so wrapped lines
            // start exactly under the first line's text.
            const end = doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            const isTask = isBullet && /^\s*\[[ xX]\]/.test(doc.sliceString(node.to, node.to + 6));
            if (isTask) out.push(hide.range(node.from, end));
            else if (isBullet) out.push(Decoration.replace({ widget: new TextWidget('•', 'cm-bullet') }).range(node.from, end));
            else out.push(Decoration.replace({ widget: new TextWidget(mark, 'cm-num') }).range(node.from, end));
          }
        } else if (name === 'TaskMarker') {
          if (!isActive(node.from, node.to)) {
            const checked = /[xX]/.test(doc.sliceString(node.from, node.to));
            const taskEnd = doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            out.push(Decoration.replace({ widget: new CheckWidget(checked, node.from) }).range(node.from, taskEnd));
          }
        } else if (name === 'ListItem') {
          let depth = 0;
          for (let up = node.node.parent; up; up = up.parent) {
            if (up.name === 'ListItem') depth += 1;
          }
          const ordered = node.node.parent && node.node.parent.name === 'OrderedList';
          out.push(Decoration.line({ class: 'cm-li' + (ordered ? ' cm-li-ol' : '') + ' cm-li-d' + Math.min(depth, 4) }).range(line(node.from).from));
        } else if (name === 'HorizontalRule') {
          if (!isActive(node.from, node.to)) out.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to));
        }
      }
    });

    // [[wikilinks]], ==highlight== and #tags are found by pattern, outside code.
    let pos = from;
    while (pos <= to) {
      const current = doc.lineAt(pos);
      pos = current.to + 1;
      if (codeRanges.some(([start, end]) => current.from >= start && current.from <= end)) continue;
      if (fm && current.to <= fm.to) continue;
      const lineActive = active.has(current.number);
      const text = current.text;
      for (const match of text.matchAll(/(^|[^!])\[\[([^\]\n]+)\]\]/g)) {
        const start = current.from + match.index + match[1].length;
        const end = start + match[2].length + 4;
        out.push(Decoration.mark({ class: 'cm-wikilink' }).range(start, end));
        if (!lineActive) {
          out.push(hide.range(start, start + 2));
          const bar = match[2].indexOf('|');
          if (bar >= 0) out.push(hide.range(start + 2, start + 2 + bar + 1));
          out.push(hide.range(end - 2, end));
        }
      }
      for (const match of text.matchAll(/(?<![\](<"'=\w])https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?]/g)) {
        const start = current.from + match.index;
        out.push(Decoration.mark({ class: 'cm-link' }).range(start, start + match[0].length));
      }
      // Inline math: $x^2$. The opening $ must be followed, and the closing $ preceded, by non-space.
      for (const match of text.matchAll(/(?<![\\$\w])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?![\d$])/g)) {
        const start = current.from + match.index;
        const end = start + match[0].length;
        if (lineActive) out.push(Decoration.mark({ class: 'cm-math-raw' }).range(start, end));
        else out.push(Decoration.replace({ widget: new MathWidget(match[1], false, start + 1) }).range(start, end));
      }
      for (const match of text.matchAll(/==([^=\n]+)==/g)) {
        const start = current.from + match.index;
        const end = start + match[0].length;
        out.push(Decoration.mark({ class: 'cm-highlight' }).range(start, end));
        if (!lineActive) {
          out.push(hide.range(start, start + 2));
          out.push(hide.range(end - 2, end));
        }
      }
      for (const match of text.matchAll(/(^|\s)(#[A-Za-z][\w/-]*)/g)) {
        const start = current.from + match.index + match[1].length;
        out.push(Decoration.mark({ class: 'cm-tag' }).range(start, start + match[2].length));
      }
    }
  }
  return Decoration.set(out, true);
}

const livePreview = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = buildInline(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged || update.selectionSet || update.transactions.some(tr => tr.effects.some(effect => effect.is(refresh)))) {
      this.decorations = buildInline(update.view);
    }
  }
}, { decorations: plugin => plugin.decorations });

// ---------- typing helpers ----------
// *|* then * gives **|** (bold), the same for _ and ~.
const doubleMark = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to || text.length !== 1 || !'*_~'.includes(text)) return false;
  if (view.state.doc.sliceString(from - 1, from) !== text || view.state.doc.sliceString(from, from + 1) !== text) return false;
  view.dispatch({ changes: { from, insert: text + text }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
  return true;
});

function wikilinkSource(context) {
  const match = context.matchBefore(/\[\[[^\]\n|#]*/);
  if (!match) return null;
  return {
    from: match.from + 2,
    filter: true,
    options: fileNames.map(name => ({
      label: name,
      apply: (view, completion, from, to) => {
        const closed = view.state.sliceDoc(to, to + 2) === ']]';
        view.dispatch({
          changes: { from, to: closed ? to + 2 : to, insert: name + ']]' },
          selection: { anchor: from + name.length + 2 }
        });
      }
    }))
  };
}

// Enter on an empty list item leaves the list at once (or moves a nested item out one level).
// The built-in markdown behaviour adds an extra blank line first, so this runs before it.
function exitEmptyListItem(view) {
  const { state } = view;
  const range = state.selection.main;
  if (!range.empty) return false;
  const line = state.doc.lineAt(range.head);
  const match = line.text.match(/^(\s*)([-*+]|\d+[.)])(\s+\[[ xX]\])?\s*$/);
  if (!match || range.head !== line.to) return false;
  if (match[1].length > 0) {
    const removed = Math.min(2, match[1].length);
    view.dispatch({ changes: { from: line.from, to: line.from + removed, insert: '' }, selection: { anchor: line.to - removed }, userEvent: 'delete.dedent' });
  } else {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: '' }, selection: { anchor: line.from }, userEvent: 'delete.dedent' });
  }
  return true;
}

// ---------- tag and property suggestions ----------
function inFrontmatter(state, lineNumber) {
  const { doc } = state;
  if (lineNumber < 2 || doc.line(1).text.trim() !== '---') return false;
  for (let n = 2; n < lineNumber; n += 1) {
    if (doc.line(n).text.trim() === '---') return false;
  }
  return true;
}

// Typing #ta offers tags that already exist in the vault.
function tagSource(context) {
  const word = context.matchBefore(/#[\w/-]*/);
  if (!word || inFrontmatter(context.state, context.state.doc.lineAt(context.pos).number)) return null;
  const before = word.from === 0 ? '' : context.state.sliceDoc(word.from - 1, word.from);
  if (before && !/\s/.test(before)) return null;
  if (word.text === '#' && !context.explicit) return null; // a lone # at line start is usually a heading
  return { from: word.from + 1, options: vocab.tags.map(tag => ({ label: tag })), validFor: /^[\w/-]*$/ };
}

// Inside the --- block: suggests property names, then values (tags for tags, earlier values for the rest).
function propertySource(context) {
  const { state, pos } = context;
  const line = state.doc.lineAt(pos);
  if (!inFrontmatter(state, line.number)) return null;
  const before = line.text.slice(0, pos - line.from);
  let key = null;
  let typed = '';
  let match = before.match(/^([\w-]+):\s*(.*)$/);
  if (match) {
    key = match[1];
    typed = match[2].split(/[,[]\s*/).pop();
  } else {
    match = before.match(/^\s*-\s+(.*)$/);
    if (match) {
      typed = match[1];
      for (let n = line.number - 1; n > 1; n -= 1) {
        const text = state.doc.line(n).text;
        const owner = text.match(/^([\w-]+):\s*$/);
        if (owner) { key = owner[1]; break; }
        if (!/^\s*-/.test(text)) break;
      }
    } else if (/^[\w-]*$/.test(before)) {
      if (before === '' && !context.explicit) return null;
      return {
        from: line.from,
        validFor: /^[\w-]*$/,
        options: vocab.keys.map(name => ({
          label: name,
          apply: (view, completion, from, to) => {
            view.dispatch({ changes: { from, to, insert: name + ': ' }, selection: { anchor: from + name.length + 2 } });
            startCompletion(view); // go straight on to this property's values
          }
        }))
      };
    } else {
      return null;
    }
  }
  if (!key) return null;
  const list = /^tags?$/i.test(key) ? vocab.tags : (vocab.values[key] || []);
  if (list.length === 0) return null;
  return { from: pos - typed.length, options: list.map(value => ({ label: value })), validFor: /^[\w/ .-]*$/ };
}

// ---------- toolbar commands ----------
function wrap(view, before, after = before) {
  view.dispatch(view.state.changeByRange(range => {
    if (range.empty) {
      return { changes: { from: range.from, insert: before + after }, range: EditorSelection.cursor(range.from + before.length) };
    }
    return {
      changes: [{ from: range.from, insert: before }, { from: range.to, insert: after }],
      range: EditorSelection.range(range.from + before.length, range.to + before.length)
    };
  }));
}

function togglePrefix(view, prefix) {
  const { state } = view;
  const changes = [];
  const seen = new Set();
  for (const range of state.selection.ranges) {
    for (let n = state.doc.lineAt(range.from).number; n <= state.doc.lineAt(range.to).number; n += 1) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      const match = line.text.match(/^(\s*)([-*+] \[[ xX]\] |[-*+] |\d+\. )?/);
      const start = line.from + match[1].length;
      const existing = match[2] || '';
      changes.push({ from: start, to: start + existing.length, insert: existing === prefix ? '' : prefix });
    }
  }
  // Map the cursor so it ends up after the new marker, ready to type.
  const set = state.changes(changes);
  view.dispatch({ changes: set, selection: state.selection.map(set, 1) });
}

function cycleHeading(view) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const match = line.text.match(/^(#{1,6}) /);
  const level = match ? match[1].length : 0;
  const next = level >= 3 ? 0 : level + 1;
  const set = view.state.changes({ from: line.from, to: line.from + (match ? match[0].length : 0), insert: next ? '#'.repeat(next) + ' ' : '' });
  view.dispatch({ changes: set, selection: view.state.selection.map(set, 1) });
}

function insertBlock(view, text, caret) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (line.text === '') {
    view.dispatch({ changes: { from: line.from, insert: text }, selection: { anchor: line.from + caret } });
  } else {
    view.dispatch({ changes: { from: line.to, insert: '\n' + text }, selection: { anchor: line.to + 1 + caret } });
  }
}

function tableOp(view, op) {
  const { doc } = view.state;
  const current = doc.lineAt(view.state.selection.main.head).number;
  if (!doc.line(current).text.trim().startsWith('|')) return;
  let first = current;
  let last = current;
  while (first > 1 && doc.line(first - 1).text.trim().startsWith('|')) first -= 1;
  while (last < doc.lines && doc.line(last + 1).text.trim().startsWith('|')) last += 1;
  const cols = doc.line(first).text.trim().replace(/^\||\|$/g, '').split('|').length;
  const changes = [];
  if (op === 'tableAddRow') {
    changes.push({ from: doc.line(Math.max(current, first + 1)).to, insert: '\n|' + '  |'.repeat(cols) });
  } else if (op === 'tableDelRow' && current > first + 1) {
    changes.push({ from: doc.line(current).from - 1, to: doc.line(current).to });
  } else if (op === 'tableAddCol') {
    for (let n = first; n <= last; n += 1) changes.push({ from: doc.line(n).to, insert: n === first + 1 ? ' --- |' : '  |' });
  } else if (op === 'tableDelCol' && cols > 1) {
    for (let n = first; n <= last; n += 1) {
      const line = doc.line(n);
      const match = line.text.match(/\|[^|]*\|\s*$/);
      if (match) changes.push({ from: line.from + match.index, to: line.to, insert: '|' });
    }
  }
  view.dispatch({ changes });
}

// ---------- find and replace (driven from the app's find bar; CodeMirror's own panel stays hidden) ----------
function applyQuery(arg) {
  const query = new SearchQuery({ search: arg.query || '', replace: arg.replace || '', caseSensitive: false });
  if (!searchPanelOpen(view.state)) openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(query) });
}

function reportFind() {
  const query = getSearchQuery(view.state);
  let count = 0;
  let index = 0;
  if (query.valid) {
    const head = view.state.selection.main;
    const cursor = query.getCursor(view.state);
    for (let item = cursor.next(); !item.done && count < 5000; item = cursor.next()) {
      count += 1;
      if (item.value.from === head.from && item.value.to === head.to) index = count;
    }
  }
  post({ type: 'find', count, index });
}

const TABLE_TEMPLATE = '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |';

const commands = {
  undo: view => undo(view),
  redo: view => redo(view),
  bold: view => wrap(view, '**'),
  italic: view => wrap(view, '*'),
  code: view => wrap(view, '`'),
  highlight: view => wrap(view, '=='),
  strike: view => wrap(view, '~~'),
  wikilink: view => wrap(view, '[[', ']]'),
  heading: cycleHeading,
  bullet: view => togglePrefix(view, '- '),
  number: view => togglePrefix(view, '1. '),
  task: view => togglePrefix(view, '- [ ] '),
  indent: view => indentMore(view),
  outdent: view => indentLess(view),
  table: view => openTableEditor(TABLE_TEMPLATE, text => insertBlock(view, text + '\n', text.length + 1)),
  callout: (view, type) => { const header = '> [!' + (type || 'note') + '] '; insertBlock(view, header, header.length); },
  insert: (view, text) => insertBlock(view, text, text.length),
  goto: (view, line) => {
    const target = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines));
    view.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 8 }) });
  },
  tableAddRow: view => tableOp(view, 'tableAddRow'),
  tableDelRow: view => tableOp(view, 'tableDelRow'),
  tableAddCol: view => tableOp(view, 'tableAddCol'),
  tableDelCol: view => tableOp(view, 'tableDelCol'),
  focus: view => view.focus(),
  blur: view => view.contentDOM.blur(),
  // Puts the cursor at the very end of the note, ready to type after the last line.
  focusEnd: view => {
    const end = view.state.doc.length;
    view.dispatch({ selection: { anchor: end }, effects: EditorView.scrollIntoView(end, { y: 'end', yMargin: 24 }) });
  },
  // Replaces the whole note as one undoable change, touching only the part that differs.
  replaceDoc: (view, arg) => {
    const old = view.state.doc.toString();
    const next = arg.text;
    if (old === next) return;
    let start = 0;
    const limit = Math.min(old.length, next.length);
    while (start < limit && old[start] === next[start]) start += 1;
    let endOld = old.length;
    let endNew = next.length;
    while (endOld > start && endNew > start && old[endOld - 1] === next[endNew - 1]) { endOld -= 1; endNew -= 1; }
    view.dispatch({ changes: { from: start, to: endOld, insert: next.slice(start, endNew) } });
  },
  setProperties: (view, arg) => {
    const doc = view.state.doc;
    let close = -1;
    if (doc.line(1).text.trim() === '---') {
      for (let n = 2; n <= doc.lines; n += 1) {
        if (doc.line(n).text.trim() === '---') { close = n; break; }
      }
    }
    if (close > 0) {
      const end = doc.line(close).to;
      if (arg.yaml === '') view.dispatch({ changes: { from: 0, to: Math.min(end + 1, doc.length), insert: '' } });
      else view.dispatch({ changes: { from: 0, to: end, insert: '---\n' + arg.yaml + '\n---' } });
    } else if (arg.yaml !== '') {
      view.dispatch({ changes: { from: 0, insert: '---\n' + arg.yaml + '\n---\n\n' } });
    }
  },
  math: view => wrap(view, '$'),
  mathBlock: view => insertBlock(view, '$$\n\n$$', 3),
  // Adds a properties block at the top (or a new line inside the existing one) and offers property names.
  properties: view => {
    const doc = view.state.doc;
    if (doc.line(1).text.trim() === '---') {
      let close = 2;
      while (close <= doc.lines && doc.line(close).text.trim() !== '---') close += 1;
      const last = doc.line(Math.min(close, doc.lines) - 1);
      view.dispatch({ changes: { from: last.to, insert: '\n' }, selection: { anchor: last.to + 1 } });
    } else {
      view.dispatch({ changes: { from: 0, insert: '---\n\n---\n' }, selection: { anchor: 4 } });
    }
    view.focus();
    startCompletion(view);
  },
  // Opens the box-and-arrow editor; the chart is inserted into the note when you tap Done.
  flowchart: view => openFlowEditor(FLOW_STARTER, src => insertBlock(view, '```mermaid\n' + src + '\n```', ('```mermaid\n' + src + '\n```').length)),
  find: (view, arg) => {
    applyQuery(arg);
    view.dispatch({ selection: { anchor: view.state.selection.main.from } });
    findNext(view);
    reportFind();
  },
  findNext: (view, arg) => { applyQuery(arg); findNext(view); reportFind(); },
  findPrev: (view, arg) => { applyQuery(arg); findPrevious(view); reportFind(); },
  replaceOne: (view, arg) => { applyQuery(arg); replaceNext(view); reportFind(); },
  replaceAll: (view, arg) => { applyQuery(arg); replaceAll(view); reportFind(); },
  findClose: view => { jumpHighlight = false; closeSearchPanel(view); },
  // Opens a search result: highlights the searched text and selects the match on its line.
  gotoMatch: (view, arg) => {
    jumpHighlight = true;
    applyQuery({ query: arg.term });
    const line = view.state.doc.line(Math.min(Math.max(arg.line + 1, 1), view.state.doc.lines));
    const from = Math.min(line.from + arg.col, line.to);
    const to = Math.min(from + arg.length, line.to);
    view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
  }
};

// ---------- tapping links and tags ----------
// Works out what a tap landed on. Lines the cursor is on stay editable, so they are skipped.
// True/false when the tap is near the text's on-screen box; null when the box can't be measured
// (for example a link that wraps onto two rows), so the caller falls back to character positions.
function nearText(editorView, start, end, x, y) {
  const a = editorView.coordsAtPos(start, 1);
  const b = editorView.coordsAtPos(end, -1);
  if (!a || !b || Math.abs(a.top - b.top) > 4) return null;
  return x >= a.left - 14 && x <= b.right + 14 && y >= a.top - 12 && y <= a.bottom + 12;
}

// Works out what a tap landed on. A finger is wider than the text, so the target is padded.
// Links on the line being edited stay editable; tags open from any line.
function targetAt(editorView, x, y) {
  const pos = editorView.posAtCoords({ x, y }, false);
  if (pos === null) return null;
  const line = editorView.state.doc.lineAt(pos);
  const lineActive = activeLines(editorView.state).has(line.number);
  const inside = (start, end) => {
    const near = nearText(editorView, start, end, x, y);
    return near === null ? pos >= start && pos <= end : near;
  };
  if (!lineActive) {
    for (const match of line.text.matchAll(/(^|[^!])\[\[([^\]\n]+)\]\]/g)) {
      const start = line.from + match.index + match[1].length;
      if (inside(start, start + match[2].length + 4)) {
        return { type: 'openLink', target: match[2].split('|')[0].split('#')[0].trim() };
      }
    }
  }
  if (!lineActive) {
    for (const match of line.text.matchAll(/(?<!!)\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const start = line.from + match.index;
      if (inside(start, start + match[0].length)) return { type: 'openUrl', url: match[2] };
    }
    for (const match of line.text.matchAll(/(?<![\](<"'=\w])https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?]/g)) {
      const start = line.from + match.index;
      if (inside(start, start + match[0].length)) return { type: 'openUrl', url: match[0] };
    }
  }
  for (const match of line.text.matchAll(/(^|\s)(#[A-Za-z][\w/-]*)/g)) {
    const start = line.from + match.index + match[1].length;
    if (inside(start, start + match[2].length)) {
      return { type: 'openTag', tag: match[2].slice(1) };
    }
  }
  return null;
}

let tapStart = null;
let lastOpen = 0;

function openTarget(hit) {
  const now = Date.now();
  if (now - lastOpen < 600) return; // a tap can arrive as both a touch and a mouse event
  lastOpen = now;
  post(hit);
}

// ---------- editor ----------
let changeTimer = null;
let contextTimer = null;

let docId = null; // which note the editor is showing; sent with every change so stale ones can be ignored

const extensions = [
      history(),
      EditorView.lineWrapping,
      markdown({ base: markdownLanguage }),
      Prec.highest(keymap.of([{ key: 'Enter', run: exitEmptyListItem }])),
      Prec.high(doubleMark),
      closeBrackets(),
      EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '"', '`', '*', '_', '~'] } }]),
      autocompletion({ override: [wikilinkSource, tagSource, propertySource], icons: false }),
      keymap.of([...closeBracketsKeymap, ...historyKeymap, ...defaultKeymap, { key: 'Tab', run: indentMore }, { key: 'Shift-Tab', run: indentLess }]),
      search({ createPanel: () => { const dom = document.createElement('div'); dom.style.display = 'none'; return { dom }; } }),
      blockField,
      livePreview,
      editable.of(EditorView.editable.of(true)),
      EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'sentences' }),
      EditorView.domEventHandlers({
        mousedown(event, editorView) {
          const hit = targetAt(editorView, event.clientX, event.clientY);
          if (!hit) return false;
          event.preventDefault();
          openTarget(hit);
          return true;
        },
        touchstart(event) {
          const touch = event.touches[0];
          tapStart = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY, time: Date.now() } : null;
          return false;
        },
        touchend(event, editorView) {
          if (!tapStart) return false;
          const touch = event.changedTouches[0];
          const isTap = Math.hypot(touch.clientX - tapStart.x, touch.clientY - tapStart.y) < 14 && Date.now() - tapStart.time < 500;
          tapStart = null;
          if (!isTap) return false;
          const hit = targetAt(editorView, touch.clientX, touch.clientY);
          if (!hit) return false;
          event.preventDefault();
          openTarget(hit);
          return true;
        }
      }),
      EditorView.updateListener.of(update => {
        if (update.focusChanged) {
          editorFocused = update.view.hasFocus;
          setTimeout(() => update.view.dispatch({ effects: refresh.of(null) }), 0); // redraw marks for the new focus state
        }
        if (update.docChanged && jumpHighlight) {
          jumpHighlight = false;
          setTimeout(() => closeSearchPanel(update.view), 0); // the first edit clears search highlights
        }
        if (update.docChanged) {
          clearTimeout(changeTimer);
          const id = docId;
          changeTimer = setTimeout(() => post({ type: 'change', id, text: update.view.state.doc.toString() }), 120);
        }
        if (update.docChanged || update.selectionSet) {
          clearTimeout(contextTimer);
          contextTimer = setTimeout(() => {
            const doc = update.view.state.doc;
            const line = doc.lineAt(update.view.state.selection.main.head);
            post({ type: 'context', inTable: line.text.trim().startsWith('|') });
          }, 100);
        }
      })
];

const view = new EditorView({
  parent: document.getElementById('editor'),
  state: EditorState.create({ doc: '', extensions })
});

function setDoc(text) {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    annotations: Transaction.addToHistory.of(false)
  });
}

function applyTheme(theme) {
  const root = document.documentElement.style;
  Object.keys(theme).forEach(key => root.setProperty('--' + key, theme[key]));
}

window.__recv = raw => {
  const message = JSON.parse(raw);
  if (message.type === 'init') {
    // Also used to switch to another note: a fresh state gives it its own undo history and cursor, so
    // undo can never bring back the previous note's text.
    clearTimeout(changeTimer);
    applyTheme(message.theme);
    fileNames = message.files;
    docId = message.id;
    readOnly = false;
    view.setState(EditorState.create({ doc: message.text, extensions }));
    view.scrollDOM.scrollTop = 0;
    post({ type: 'opened', id: message.id });
  } else if (message.type === 'setText') {
    if (view.state.doc.toString() !== message.text) setDoc(message.text);
  } else if (message.type === 'files') {
    fileNames = message.files;
  } else if (message.type === 'vocab') {
    vocab = { tags: message.tags, keys: mergeKeys(message.keys), values: message.values };
  } else if (message.type === 'image') {
    window.__image(message.id, message.uri);
  } else if (message.type === 'readOnly') {
    readOnly = message.value;
    view.dispatch({ effects: [editable.reconfigure(EditorView.editable.of(!readOnly)), refresh.of(null)] });
  } else if (message.type === 'cmd' && commands[message.name]) {
    commands[message.name](view, message.arg);
    if (!NO_FOCUS.has(message.name)) view.focus();
  }
};

// A quick horizontal swipe is sent to the app: right opens the notes list, left opens the note's menu.
// Wide tables, formulas and the flowchart editor keep their own sideways gestures.
let swipeStart = null;
document.addEventListener('touchstart', event => {
  if (event.touches.length !== 1 || document.querySelector('.fc, .zoom')) { swipeStart = null; return; }
  const touch = event.touches[0];
  swipeStart = { x: touch.clientX, y: touch.clientY, time: Date.now(), blocked: Boolean(event.target.closest && event.target.closest('.cm-table, .cm-math-block, .cm-flow')) };
}, { passive: true });
document.addEventListener('touchend', event => {
  const start = swipeStart;
  swipeStart = null;
  if (!start || start.blocked || !view.state.selection.main.empty) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - start.x;
  const dy = touch.clientY - start.y;
  if (Date.now() - start.time > 500 || Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.5) return;
  post({ type: 'swipe', direction: dx > 0 ? 'right' : 'left' });
}, { passive: true });

post({ type: 'ready' });
