// Flowcharts are stored as Mermaid text (so desktop Obsidian can draw them too), plus
// "%% pos A 120 40" comment lines that remember where each box was placed.
const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE = /^([A-Za-z0-9_]+)\s*(?:\(\[(.*?)\]\)|\(\((.*?)\)\)|\[(.*?)\]|\((.*?)\)|\{(.*?)\})?/;
const ARROW = /^\s*(?:--\s+([^->|][^>]*?)\s+-->|(-->|---|==>|-\.->))(?:\s*\|([^|]*)\|)?\s*/;
const SKIP = /^(subgraph|end|style|classDef|class|click|linkStyle|direction)\b/;
const STYLE_OF = { '-->': 'arrow', '---': 'line', '==>': 'thick', '-.->': 'dashed' };
const ARROW_OF = { arrow: '-->', line: '---', thick: '==>', dashed: '-.->' };
const DEFS = '<defs><marker id="fc-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>';

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unquote = text => text.trim().replace(/^"(.*)"$/, '$1').replace(/<br\s*\/?>/gi, '\n').replace(/#quot;/g, '"');

// ---------- parsing and saving ----------
function addNode(flow, match) {
  const id = match[1];
  const texts = [match[2], match[3], match[4], match[5], match[6]];
  const shapes = ['round', 'circle', 'rect', 'round', 'diamond'];
  const at = texts.findIndex(text => text !== undefined);
  if (at >= 0) {
    flow.nodes.set(id, { id, text: unquote(texts[at]), shape: shapes[at] });
  } else if (!flow.nodes.has(id)) {
    flow.nodes.set(id, { id, text: id, shape: 'rect' });
  }
  return id;
}

function parseStatement(flow, line) {
  if (SKIP.test(line)) return false;
  let rest = line;
  let previous = null;
  let pending = null;
  let found = false;
  while (rest) {
    const match = rest.match(NODE);
    if (!match) break;
    const id = addNode(flow, match);
    found = true;
    if (previous !== null && pending) flow.edges.push({ from: previous, to: id, label: pending.label, style: pending.style });
    previous = id;
    rest = rest.slice(match[0].length);
    const arrow = rest.match(ARROW);
    if (!arrow) break;
    pending = { label: (arrow[1] || arrow[3] || '').trim(), style: STYLE_OF[arrow[2]] || 'arrow' };
    rest = rest.slice(arrow[0].length);
  }
  return found;
}

export function parseFlow(src) {
  const flow = { dir: 'TD', nodes: new Map(), edges: [], pos: {}, extra: [] };
  src.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    if (index === 0 && /^(flowchart|graph)\b/i.test(line)) {
      const match = line.match(/^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)/i);
      if (match) flow.dir = match[1].toUpperCase() === 'LR' || match[1].toUpperCase() === 'RL' ? 'LR' : 'TD';
      return;
    }
    const pos = line.match(/^%%\s*pos\s+(\S+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);
    if (pos) { flow.pos[pos[1]] = { x: Number(pos[2]), y: Number(pos[3]) }; return; }
    if (line.startsWith('%%')) return;
    if (!parseStatement(flow, line)) flow.extra.push(raw);
  });
  return flow;
}

function wrapNode(node) {
  const text = '"' + String(node.text).replace(/"/g, '#quot;').replace(/\n/g, '<br/>') + '"';
  if (node.shape === 'diamond') return '{' + text + '}';
  if (node.shape === 'circle') return '((' + text + '))';
  if (node.shape === 'round') return '(' + text + ')';
  return '[' + text + ']';
}

export function serializeFlow(flow) {
  const out = ['flowchart ' + flow.dir];
  flow.nodes.forEach(node => out.push('  ' + node.id + wrapNode(node)));
  flow.edges.forEach(edge => {
    const label = edge.label ? '|' + edge.label.replace(/\|/g, '/') + '|' : '';
    out.push('  ' + edge.from + ' ' + ARROW_OF[edge.style || 'arrow'] + label + ' ' + edge.to);
  });
  flow.extra.forEach(line => out.push(line));
  flow.nodes.forEach(node => {
    const p = flow.pos[node.id];
    if (p) out.push('%% pos ' + node.id + ' ' + Math.round(p.x) + ' ' + Math.round(p.y));
  });
  return out.join('\n');
}

// ---------- layout ----------
function wrapText(text) {
  const out = [];
  String(text).split('\n').forEach(part => {
    let line = '';
    part.split(/\s+/).forEach(word => {
      if ((line + ' ' + word).trim().length > 18 && line) { out.push(line); line = word; } else { line = (line + ' ' + word).trim(); }
    });
    out.push(line);
  });
  return out.slice(0, 5);
}

function sizeOf(node) {
  const lines = wrapText(node.text);
  const longest = Math.max(4, ...lines.map(line => line.length));
  let w = longest * 8.5 + 32;
  let h = lines.length * 18 + 22;
  if (node.shape === 'diamond') { w *= 1.5; h *= 1.7; } else if (node.shape === 'circle') { w = Math.max(w * 0.85, h) + 8; h = w; }
  return { w: Math.max(84, w), h: Math.max(44, h), lines };
}

// Layers boxes by how far they are from the start of the flow; loops are ignored when layering.
export function autoLayout(flow) {
  const ids = Array.from(flow.nodes.keys());
  if (ids.length === 0) return {};
  const sizes = {};
  ids.forEach(id => { sizes[id] = sizeOf(flow.nodes.get(id)); });
  const state = {};
  const back = new Set();
  const visit = id => {
    state[id] = 1;
    flow.edges.forEach(edge => {
      if (edge.from !== id) return;
      if (state[edge.to] === 1) back.add(edge); else if (!state[edge.to]) visit(edge.to);
    });
    state[id] = 2;
  };
  const targets = new Set(flow.edges.map(edge => edge.to));
  ids.filter(id => !targets.has(id)).concat(ids).forEach(id => { if (!state[id]) visit(id); });
  const layer = {};
  ids.forEach(id => { layer[id] = 0; });
  for (let i = 0; i < ids.length; i += 1) {
    flow.edges.forEach(edge => { if (!back.has(edge) && layer[edge.to] < layer[edge.from] + 1) layer[edge.to] = layer[edge.from] + 1; });
  }
  const cellW = Math.max(...ids.map(id => sizes[id].w)) + 50;
  const cellH = Math.max(...ids.map(id => sizes[id].h)) + 60;
  const rows = {};
  ids.forEach(id => { (rows[layer[id]] = rows[layer[id]] || []).push(id); });
  const pos = {};
  Object.keys(rows).forEach(l => {
    rows[l].forEach((id, i) => {
      const offset = i - (rows[l].length - 1) / 2;
      pos[id] = flow.dir === 'LR' ? { x: l * (cellW + 20), y: offset * cellH } : { x: offset * cellW, y: l * cellH };
    });
  });
  return pos;
}

export function fillPositions(flow) {
  const missing = Array.from(flow.nodes.keys()).filter(id => !flow.pos[id]);
  if (missing.length === 0) return;
  const auto = autoLayout(flow);
  missing.forEach(id => { flow.pos[id] = auto[id]; });
}

// ---------- drawing ----------
function edgePoint(shape, p, size, tx, ty) {
  const dx = tx - p.x;
  const dy = ty - p.y;
  if (dx === 0 && dy === 0) return p;
  const hw = size.w / 2;
  const hh = size.h / 2;
  let t;
  if (shape === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else if (shape === 'circle') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  return { x: p.x + dx * t, y: p.y + dy * t };
}

function nodeSvg(node, p, size, state) {
  const { w, h, lines } = size;
  let shape;
  if (node.shape === 'diamond') shape = '<polygon points="' + p.x + ',' + (p.y - h / 2) + ' ' + (p.x + w / 2) + ',' + p.y + ' ' + p.x + ',' + (p.y + h / 2) + ' ' + (p.x - w / 2) + ',' + p.y + '"/>';
  else if (node.shape === 'circle') shape = '<ellipse cx="' + p.x + '" cy="' + p.y + '" rx="' + w / 2 + '" ry="' + h / 2 + '"/>';
  else shape = '<rect x="' + (p.x - w / 2) + '" y="' + (p.y - h / 2) + '" width="' + w + '" height="' + h + '" rx="' + (node.shape === 'round' ? h / 2 : 8) + '"/>';
  const top = p.y - (lines.length - 1) * 9;
  const text = lines.map((line, i) => '<tspan x="' + p.x + '" y="' + (top + i * 18 + 5) + '">' + esc(line) + '</tspan>').join('');
  return '<g class="fc-node' + state + '" data-node="' + esc(node.id) + '">' + shape + '<text text-anchor="middle">' + text + '</text></g>';
}

function edgeSvg(flow, edge, index, sizes, selected) {
  const a = flow.nodes.get(edge.from);
  const b = flow.nodes.get(edge.to);
  const pa = flow.pos[edge.from];
  const pb = flow.pos[edge.to];
  if (!a || !b || !pa || !pb) return '';
  const cls = 'fc-edge' + (edge.style === 'dashed' ? ' dashed' : '') + (edge.style === 'thick' ? ' thick' : '') + (selected ? ' sel' : '');
  const marker = edge.style === 'line' ? '' : ' marker-end="url(#fc-arrow)"';
  let d;
  let lx;
  let ly;
  if (edge.from === edge.to) {
    const w = sizes[a.id].w / 2;
    d = 'M' + (pa.x + w) + ' ' + (pa.y - 8) + ' C' + (pa.x + w + 55) + ' ' + (pa.y - 45) + ' ' + (pa.x + w + 55) + ' ' + (pa.y + 45) + ' ' + (pa.x + w) + ' ' + (pa.y + 8);
    lx = pa.x + w + 46;
    ly = pa.y;
  } else {
    const reverse = flow.edges.some(other => other !== edge && other.from === edge.to && other.to === edge.from);
    const len = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1;
    const bend = reverse ? 34 : 0;
    const cx = (pa.x + pb.x) / 2 - (pb.y - pa.y) / len * bend;
    const cy = (pa.y + pb.y) / 2 + (pb.x - pa.x) / len * bend;
    const p0 = edgePoint(a.shape, pa, sizes[a.id], cx, cy);
    const p1 = edgePoint(b.shape, pb, sizes[b.id], cx, cy);
    d = 'M' + p0.x + ' ' + p0.y + ' Q' + cx + ' ' + cy + ' ' + p1.x + ' ' + p1.y;
    lx = 0.25 * p0.x + 0.5 * cx + 0.25 * p1.x;
    ly = 0.25 * p0.y + 0.5 * cy + 0.25 * p1.y;
  }
  let label = '';
  if (edge.label) {
    const w = edge.label.length * 7 + 12;
    label = '<rect class="fc-label-bg" x="' + (lx - w / 2) + '" y="' + (ly - 10) + '" width="' + w + '" height="20" rx="4"/><text class="fc-label" x="' + lx + '" y="' + (ly + 4) + '" text-anchor="middle">' + esc(edge.label) + '</text>';
  }
  return '<g class="' + cls + '"><path class="fc-line" d="' + d + '"' + marker + '/><path class="fc-hit" d="' + d + '" data-edge="' + index + '"/>' + label + '</g>';
}

function drawFlow(flow, ui) {
  const sizes = {};
  flow.nodes.forEach(node => { sizes[node.id] = sizeOf(node); });
  let edges = '';
  flow.edges.forEach((edge, i) => { edges += edgeSvg(flow, edge, i, sizes, ui.selectedEdge === i); });
  let nodes = '';
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  flow.nodes.forEach(node => {
    const p = flow.pos[node.id];
    if (!p) return;
    const s = sizes[node.id];
    nodes += nodeSvg(node, p, s, ui.selectedNode === node.id ? ' sel' : (ui.source === node.id ? ' src' : ''));
    minX = Math.min(minX, p.x - s.w / 2); maxX = Math.max(maxX, p.x + s.w / 2);
    minY = Math.min(minY, p.y - s.h / 2); maxY = Math.max(maxY, p.y + s.h / 2);
  });
  const bounds = nodes ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : { x: 0, y: 0, w: 200, h: 100 };
  return { markup: edges + nodes, bounds };
}

/** A static drawing of the flowchart, used where it appears inside a note. */
export function flowSvg(flow) {
  const { markup, bounds } = drawFlow(flow, {});
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', (bounds.x - 24) + ' ' + (bounds.y - 24) + ' ' + (bounds.w + 48) + ' ' + (bounds.h + 48));
  svg.style.cssText = 'display:block;width:100%;height:auto;max-width:' + (bounds.w + 48) + 'px;margin:0 auto;';
  svg.innerHTML = DEFS + markup;
  return svg;
}

// ---------- the editor: drag boxes, tap to select, connect with arrows ----------
export function openFlowEditor(src, onDone) {
  const flow = parseFlow(src);
  if (flow.nodes.size === 0) {
    flow.nodes.set('A', { id: 'A', text: 'Start', shape: 'rect' });
    flow.nodes.set('B', { id: 'B', text: 'Next step', shape: 'rect' });
    flow.edges.push({ from: 'A', to: 'B', label: '', style: 'arrow' });
  }
  fillPositions(flow);
  const ui = { selectedNode: null, selectedEdge: null, source: null, connecting: false };
  const view = { x: 0, y: 0, k: 1 };

  // Undo and redo keep whole-chart snapshots. Typing in one box or arrow label counts as one step.
  const past = [];
  const future = [];
  let typing = null;
  const snapshot = () => JSON.stringify({ dir: flow.dir, nodes: Array.from(flow.nodes.values()), edges: flow.edges, pos: flow.pos });

  function updateHistoryButtons() {
    root.querySelector('[data-act="undo"]').disabled = past.length === 0;
    root.querySelector('[data-act="redo"]').disabled = future.length === 0;
  }

  function record() {
    past.push(snapshot());
    if (past.length > 100) past.shift();
    future.length = 0;
    updateHistoryButtons();
  }

  function restore(json) {
    const saved = JSON.parse(json);
    flow.dir = saved.dir;
    flow.nodes = new Map(saved.nodes.map(node => [node.id, node]));
    flow.edges = saved.edges;
    flow.pos = saved.pos;
    if (ui.selectedNode && !flow.nodes.has(ui.selectedNode)) ui.selectedNode = null;
    ui.selectedEdge = null;
    ui.connecting = false;
    ui.source = null;
    render();
    panel();
    updateHistoryButtons();
  }

  function undo() {
    if (past.length === 0) return;
    future.push(snapshot());
    restore(past.pop());
  }

  function redo() {
    if (future.length === 0) return;
    past.push(snapshot());
    restore(future.pop());
  }

  const root = document.createElement('div');
  root.className = 'fc';
  root.innerHTML = '<div class="fc-top"><button data-act="cancel">Cancel</button><span class="fc-hist"><button data-act="undo">↶</button><button data-act="redo">↷</button></span><button data-act="done">Done</button></div>'
    + '<svg class="fc-canvas"></svg><div class="fc-panel"></div>'
    + '<div class="fc-bar"><button data-act="add">＋ Box</button><button data-act="connect">→ Connect</button><button data-act="dir"></button><button data-act="tidy">Tidy</button></div>';
  const svg = root.querySelector('.fc-canvas');
  const panelBox = root.querySelector('.fc-panel');
  const dirButton = root.querySelector('[data-act="dir"]');

  function render() {
    svg.innerHTML = DEFS + '<g transform="translate(' + view.x + ',' + view.y + ') scale(' + view.k + ')">' + drawFlow(flow, ui).markup + '</g>';
    dirButton.textContent = flow.dir === 'LR' ? '⇄ Left→right' : '⇅ Top→down';
  }

  function fit() {
    const { bounds } = drawFlow(flow, ui);
    const w = svg.clientWidth || 300;
    const h = svg.clientHeight || 300;
    view.k = Math.min(1, (w - 40) / bounds.w, (h - 40) / bounds.h);
    view.x = w / 2 - (bounds.x + bounds.w / 2) * view.k;
    view.y = h / 2 - (bounds.y + bounds.h / 2) * view.k;
    render();
  }

  function button(label, attrs, active) {
    return '<button ' + attrs + (active ? ' class="on"' : '') + '>' + label + '</button>';
  }

  function panel() {
    typing = null;
    const node = ui.selectedNode && flow.nodes.get(ui.selectedNode);
    const edge = ui.selectedEdge !== null && flow.edges[ui.selectedEdge];
    if (ui.connecting) {
      panelBox.innerHTML = '<span class="fc-hint">' + (ui.source ? 'Now tap the box the arrow should point to.' : 'Tap the box the arrow should start from.') + '</span><div class="fc-row">' + button('Cancel', 'data-act="stopconnect"') + '</div>';
    } else if (node) {
      panelBox.innerHTML = '<input class="fc-text" value="' + esc(node.text) + '" placeholder="Box text"><div class="fc-row">'
        + [['rect', '▭'], ['round', '⬭'], ['diamond', '◇'], ['circle', '○']].map(([shape, icon]) => button(icon, 'data-shape="' + shape + '"', node.shape === shape)).join('')
        + button('Arrow from here', 'data-act="from"') + button('Delete', 'data-act="delnode" class="danger"') + '</div>';
      const input = panelBox.querySelector('input');
      input.addEventListener('input', () => {
        if (typing !== 'n' + node.id) { record(); typing = 'n' + node.id; }
        node.text = input.value || ' ';
        render();
      });
    } else if (edge) {
      panelBox.innerHTML = '<input class="fc-text" value="' + esc(edge.label) + '" placeholder="Arrow label (optional)"><div class="fc-row">'
        + [['arrow', '→'], ['dashed', '⇢'], ['thick', '⇒'], ['line', '—']].map(([style, icon]) => button(icon, 'data-style="' + style + '"', (edge.style || 'arrow') === style)).join('')
        + button('Reverse', 'data-act="reverse"') + button('Delete', 'data-act="deledge" class="danger"') + '</div>';
      const input = panelBox.querySelector('input');
      input.addEventListener('input', () => {
        if (typing !== 'e' + ui.selectedEdge) { record(); typing = 'e' + ui.selectedEdge; }
        edge.label = input.value;
        render();
      });
    } else {
      panelBox.innerHTML = '<span class="fc-hint">Tap a box to edit it, drag to move it. ＋ Box adds a box after the selected one.</span>';
    }
  }

  function select(nodeId, edgeIndex) {
    ui.selectedNode = nodeId;
    ui.selectedEdge = edgeIndex;
    render();
    panel();
  }

  function nextId() {
    for (let i = 0; ; i += 1) {
      const id = i < 26 ? String.fromCharCode(65 + i) : 'N' + i;
      if (!flow.nodes.has(id)) return id;
    }
  }

  function occupied(point) {
    return Array.from(flow.nodes.keys()).some(id => Math.abs(flow.pos[id].x - point.x) < 120 && Math.abs(flow.pos[id].y - point.y) < 60);
  }

  function addBox() {
    const id = nextId();
    const from = ui.selectedNode && flow.nodes.has(ui.selectedNode) ? ui.selectedNode : null;
    let point;
    if (from) {
      const p = flow.pos[from];
      point = flow.dir === 'LR' ? { x: p.x + 200, y: p.y } : { x: p.x, y: p.y + 120 };
      for (let i = 0; i < 20 && occupied(point); i += 1) {
        point = flow.dir === 'LR' ? { x: point.x, y: point.y + 80 } : { x: point.x + 160, y: point.y };
      }
    } else {
      point = { x: (svg.clientWidth / 2 - view.x) / view.k, y: (svg.clientHeight / 2 - view.y) / view.k };
    }
    record();
    flow.nodes.set(id, { id, text: 'New box', shape: 'rect' });
    flow.pos[id] = point;
    if (from) flow.edges.push({ from, to: id, label: '', style: 'arrow' });
    select(id, null);
    const input = panelBox.querySelector('input');
    if (input) { input.focus(); input.select(); }
  }

  function tapNode(id) {
    if (ui.connecting) {
      if (!ui.source) {
        ui.source = id;
      } else if (ui.source !== id) {
        record();
        flow.edges.push({ from: ui.source, to: id, label: '', style: 'arrow' });
        ui.connecting = false;
        ui.source = null;
        select(null, flow.edges.length - 1);
        return;
      } else {
        ui.source = null;
      }
      render();
      panel();
    } else {
      select(id, null);
    }
  }

  function startConnect(from) {
    ui.connecting = true;
    ui.source = from || null;
    ui.selectedEdge = null;
    render();
    panel();
  }

  function removeNode() {
    const id = ui.selectedNode;
    record();
    flow.nodes.delete(id);
    delete flow.pos[id];
    flow.edges = flow.edges.filter(edge => edge.from !== id && edge.to !== id);
    select(null, null);
  }

  root.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    const node = ui.selectedNode && flow.nodes.get(ui.selectedNode);
    const edge = ui.selectedEdge !== null && flow.edges[ui.selectedEdge];
    if (target.dataset.shape && node) { record(); node.shape = target.dataset.shape; render(); panel(); return; }
    if (target.dataset.style && edge) { record(); edge.style = target.dataset.style; render(); panel(); return; }
    const act = target.dataset.act;
    if (act === 'cancel') root.remove();
    else if (act === 'done') { root.remove(); onDone(serializeFlow(flow)); }
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'add') addBox();
    else if (act === 'connect') startConnect(node ? node.id : null);
    else if (act === 'from' && node) startConnect(node.id);
    else if (act === 'stopconnect') { ui.connecting = false; ui.source = null; render(); panel(); }
    else if (act === 'delnode' && node) removeNode();
    else if (act === 'deledge' && edge) { record(); flow.edges.splice(ui.selectedEdge, 1); select(null, null); }
    else if (act === 'reverse' && edge) { record(); const from = edge.from; edge.from = edge.to; edge.to = from; render(); }
    else if (act === 'dir') { record(); flow.dir = flow.dir === 'LR' ? 'TD' : 'LR'; flow.pos = autoLayout(flow); fit(); }
    else if (act === 'tidy') { record(); flow.pos = autoLayout(flow); fit(); }
  });

  // One finger drags a box (or the canvas); two fingers pinch to zoom.
  const pointers = new Map();
  let drag = null;
  let pinch = null;
  const mid = () => {
    const [a, b] = Array.from(pointers.values());
    const rect = svg.getBoundingClientRect();
    return { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  svg.addEventListener('pointerdown', event => {
    svg.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      drag = null;
      const m = mid();
      pinch = { dist: m.dist, k: view.k, wx: (m.x - view.x) / view.k, wy: (m.y - view.y) / view.k };
      return;
    }
    const hit = event.target.closest('[data-node],[data-edge]');
    drag = { startX: event.clientX, startY: event.clientY, moved: false, id: hit ? hit.dataset.node : undefined, edge: hit && hit.dataset.edge !== undefined ? Number(hit.dataset.edge) : null };
    if (drag.id) { drag.ox = flow.pos[drag.id].x; drag.oy = flow.pos[drag.id].y; } else { drag.ox = view.x; drag.oy = view.y; }
  });

  svg.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && pointers.size >= 2) {
      const m = mid();
      view.k = Math.min(3, Math.max(0.25, pinch.k * m.dist / pinch.dist));
      view.x = m.x - pinch.wx * view.k;
      view.y = m.y - pinch.wy * view.k;
      render();
      return;
    }
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved && drag.id) record();
    drag.moved = true;
    if (drag.id) flow.pos[drag.id] = { x: drag.ox + dx / view.k, y: drag.oy + dy / view.k };
    else { view.x = drag.ox + dx; view.y = drag.oy + dy; }
    render();
  });

  const release = event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; drag = null; return; }
    if (drag && !drag.moved) {
      if (drag.id) tapNode(drag.id);
      else if (drag.edge !== null) { ui.connecting = false; select(null, drag.edge); }
      else if (ui.connecting) { ui.source = null; render(); panel(); } else select(null, null);
    }
    drag = null;
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  document.body.appendChild(root);
  panel();
  updateHistoryButtons();
  requestAnimationFrame(fit);
}
