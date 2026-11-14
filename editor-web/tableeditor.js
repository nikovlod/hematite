// A grid editor for tables: type in cells, add or remove rows and columns, set column alignment.
// The table is saved back as tidy, aligned Markdown.
const splitCells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/);

function parseTable(src) {
  const lines = src.split('\n');
  const aligns = splitCells(lines[1] || '').map(cell => {
    const spec = cell.trim();
    if (/^:-+:$/.test(spec)) return 'center';
    return /-:$/.test(spec) ? 'right' : 'left';
  });
  const rows = lines.filter((line, index) => index !== 1).map(line => splitCells(line).map(cell => cell.trim().replace(/\\\|/g, '|')));
  const cols = Math.max(1, ...rows.map(row => row.length));
  rows.forEach(row => { while (row.length < cols) row.push(''); });
  while (aligns.length < cols) aligns.push('left');
  return { rows, aligns: aligns.slice(0, cols) };
}

function tableToText(rows, aligns) {
  const escape = value => value.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
  const cells = rows.map(row => row.map(escape));
  const widths = aligns.map((align, c) => Math.min(40, Math.max(3, ...cells.map(row => row[c].length))));
  const line = row => '| ' + row.map((value, c) => value.padEnd(widths[c])).join(' | ') + ' |';
  const mark = (align, width) => {
    if (align === 'center') return ':' + '-'.repeat(width - 2) + ':';
    return align === 'right' ? '-'.repeat(width - 1) + ':' : '-'.repeat(width);
  };
  const separator = '| ' + aligns.map((align, c) => mark(align, widths[c])).join(' | ') + ' |';
  return [line(cells[0]), separator].concat(cells.slice(1).map(line)).join('\n');
}

export function openTableEditor(src, onDone) {
  const { rows, aligns } = parseTable(src);
  let at = { r: 0, c: 0 };

  const root = document.createElement('div');
  root.className = 'fc te';
  root.innerHTML = '<div class="fc-top"><button data-act="cancel">Cancel</button><span>Table</span><button data-act="done">Done</button></div>'
    + '<div class="te-scroll"><table class="te-grid"></table></div>'
    + '<div class="fc-bar te-bar"><button data-act="addRow">＋ Row</button><button data-act="addCol">＋ Column</button>'
    + '<button data-act="delRow">− Row</button><button data-act="delCol">− Column</button>'
    + '<button data-act="left">⇤</button><button data-act="center">↔</button><button data-act="right">⇥</button></div>';
  const grid = root.querySelector('.te-grid');

  function mark() {
    grid.querySelectorAll('input').forEach(input => input.classList.toggle('te-col', Number(input.dataset.c) === at.c));
  }

  function focusCell(r, c) {
    const input = grid.querySelector('[data-r="' + r + '"][data-c="' + c + '"]');
    if (input) input.focus();
  }

  function render() {
    grid.innerHTML = '';
    rows.forEach((row, r) => {
      const tr = grid.insertRow();
      row.forEach((value, c) => {
        const input = document.createElement('input');
        input.value = value;
        input.dataset.r = r;
        input.dataset.c = c;
        input.style.textAlign = aligns[c];
        if (r === 0) input.className = 'te-head';
        input.addEventListener('input', () => { rows[r][c] = input.value; });
        input.addEventListener('focus', () => { at = { r, c }; mark(); });
        input.addEventListener('keydown', event => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (r === rows.length - 1) rows.push(new Array(aligns.length).fill(''));
          render();
          focusCell(r + 1, c);
        });
        tr.insertCell().appendChild(input);
      });
    });
    mark();
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const act = button.dataset.act;
    if (act === 'cancel') { root.remove(); return; }
    if (act === 'done') { root.remove(); onDone(tableToText(rows, aligns)); return; }
    if (act === 'addRow') {
      rows.splice(at.r + 1, 0, new Array(aligns.length).fill(''));
      render();
      focusCell(at.r + 1, at.c);
    } else if (act === 'addCol') {
      rows.forEach(row => row.splice(at.c + 1, 0, ''));
      aligns.splice(at.c + 1, 0, 'left');
      render();
      focusCell(at.r, at.c + 1);
    } else if (act === 'delRow' && at.r > 0 && rows.length > 2) {
      rows.splice(at.r, 1);
      render();
      focusCell(Math.min(at.r, rows.length - 1), at.c);
    } else if (act === 'delCol' && aligns.length > 1) {
      rows.forEach(row => row.splice(at.c, 1));
      aligns.splice(at.c, 1);
      render();
      focusCell(at.r, Math.min(at.c, aligns.length - 1));
    } else if (act === 'left' || act === 'center' || act === 'right') {
      aligns[at.c] = act;
      grid.querySelectorAll('[data-c="' + at.c + '"]').forEach(input => { input.style.textAlign = act; });
    }
  });

  document.body.appendChild(root);
  render();
}
