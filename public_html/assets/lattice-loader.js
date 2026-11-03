// LatticeLoader - React Bits (Vanilla ES Module edition for LifeOS)
// Adapted from React Bits (https://reactbits.dev). Pair with lattice-loader.css.

const PATTERNS = {
  arrow: { 3: { cells: [1, 2, 3, 0, 1, 2, 1, 2, 3], loop: 7.2, scale: 1 } },
  dots: { 3: { cells: [0, 1, 2, 0, 1, 2, 0, 1, 2], loop: 3, scale: 2.4 } },
  ripple: { 3: { cells: [2, 1, 2, 1, 0, 1, 2, 1, 2], loop: 4.8, scale: 1.5 } },
  spiral: { 3: { cells: [0, 1, 2, 7, 8, 3, 6, 5, 4], loop: 9, scale: 1.2, lit: 0.35 } },
  orbit: {
    3: { cells: [0, 1, 2, 7, null, 3, 6, 5, 4], loop: 8, scale: 1.2 },
    4: { cells: [0, 1, 2, 3, 11, null, null, 4, 10, null, null, 5, 9, 8, 7, 6], loop: 6, scale: 1.2, lit: 0.45 }
  },
  snake: {
    3: { cells: [0, 1, 2, 5, 4, 3, 6, 7, 8], loop: 9, scale: 1, lit: 0.35 },
    4: { cells: [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12], loop: 16, scale: 1, lit: 0.25 }
  },
  sweep: { 4: { cells: [0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 6], loop: 5, scale: 1, lit: 0.45 } },
  spin: { 4: { cells: [0, 0, 1, 1, 0, 0, 1, 1, 3, 3, 2, 2, 3, 3, 2, 2], loop: 4, scale: 1.6, lit: 0.35 } },
  rain: { 4: { cells: [0, 2, 1, 3, 1, 3, 2, 4, 2, 4, 3, 5, 3, 5, 4, 6], loop: 4, scale: 1.2, lit: 0.35 } },
  pulse: { 4: { cells: [2, 1, 1, 2, 1, 0, 0, 1, 1, 0, 0, 1, 2, 1, 1, 2], loop: 2.4, scale: 2.5, lit: 0.45 } }
};
const DEFAULT_PATTERN = { 3: 'orbit', 4: 'sweep' };
const MARKS = {
  3: { done: [2, 3, 5, 7], error: [0, 2, 4, 6, 8] },
  4: { done: [7, 8, 10, 13], error: [0, 3, 5, 6, 9, 10, 12, 15] }
};

const resolvePattern = (pattern, grid) => {
  if (typeof pattern === 'string') return PATTERNS[pattern]?.[grid] || PATTERNS[DEFAULT_PATTERN[grid]][grid];
  const cells = Array.from({ length: grid * grid }, (_, i) => pattern.cells[i] ?? null);
  const max = Math.max(0, ...cells.filter((v) => v != null));
  return { cells, loop: pattern.loop ?? max + 4.2, scale: pattern.scale ?? 1, lit: pattern.lit ?? 0.62 };
};
const fmt = (ds) => (ds < 600 ? `${(ds / 10).toFixed(1)}s` : `${Math.floor(ds / 600)}m ${((ds % 600) / 10).toFixed(1)}s`);
const spoken = (ds) => (ds < 600 ? `${(ds / 10).toFixed(1)} seconds` : `${Math.floor(ds / 600)} minutes ${((ds % 600) / 10).toFixed(1)} seconds`);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * @param {HTMLElement} host
 * @param {object} options label, doneLabel, errorLabel, status ('working'|'done'|'error'), pattern, grid,
 *   shape, color, doneColor, errorColor, cellSize, gap, fontSize, step, idleOpacity, glow, glowColor,
 *   showTimer, elapsed
 * @returns {{setStatus(status: string): void, destroy(): void}}
 */
export function createLatticeLoader(host, options = {}) {
  const o = {
    label: 'Thinking', doneLabel: 'Done in', errorLabel: 'Failed after', status: 'working', pattern: 'orbit', grid: 3,
    shape: 'round', color: 'currentColor', doneColor: '#22c55e', errorColor: '#ef4444', cellSize: 6, gap: 2,
    fontSize: 14, step: 90, idleOpacity: 0.15, glow: false, glowColor: '', showTimer: true, ...options
  };
  const n = o.grid === 4 ? 4 : 3;
  const pat = resolvePattern(o.pattern, n);
  const marks = MARKS[n];
  const d = o.step * pat.scale;
  const cycle = Math.round(pat.loop * d);

  const root = document.createElement('span');
  root.setAttribute('role', 'status');
  root.className = 'lattice-loader';
  root.dataset.shape = o.shape;
  if (o.glow) root.dataset.glow = '';
  const vars = {
    '--ll-n': n, '--ll-cell': `${o.cellSize}px`, '--ll-gap': `${o.gap}px`, '--ll-font': `${o.fontSize}px`,
    '--ll-color': o.color, '--ll-idle': o.idleOpacity, '--ll-glow': o.glowColor || o.color, '--ll-cycle': `${cycle}ms`
  };
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, String(value));

  const lit = pat.lit && pat.lit !== 0.62 ? Math.round(pat.lit * 100) : null;
  const runCells = pat.cells.map((unit) => unit == null
    ? '<span class="lattice-loader__cell" data-hole></span>'
    : `<span class="lattice-loader__cell"${lit ? ` data-lit="${lit}"` : ''} style="animation-delay:${Math.round(unit * d)}ms"></span>`).join('');
  root.innerHTML = `
    <span class="lattice-loader__grid" aria-hidden="true">
      <span class="lattice-loader__layer lattice-loader__run">${runCells}</span>
      <span class="lattice-loader__layer lattice-loader__mark">${pat.cells.map(() => '<span class="lattice-loader__cell"></span>').join('')}</span>
    </span>
    <span class="lattice-loader__label" aria-hidden="true">
      <span class="lattice-loader__text" data-for="working">${esc(o.label)}</span>
      <span class="lattice-loader__text" data-for="done">${esc(o.doneLabel)}</span>
      <span class="lattice-loader__text" data-for="error">${esc(o.errorLabel)}</span>
    </span>
    ${o.showTimer ? '<span class="lattice-loader__timer" aria-hidden="true">0.0s</span>' : ''}
    <span class="lattice-loader__sr"></span>`;
  host.replaceChildren(root);

  const timer = root.querySelector('.lattice-loader__timer');
  const sr = root.querySelector('.lattice-loader__sr');
  const markCells = [...root.querySelectorAll('.lattice-loader__mark .lattice-loader__cell')];
  let ds = 0, interval = null, status = null, lastMark = 'done';

  const paint = (value) => { ds = value; if (timer) timer.textContent = fmt(value); };

  function setStatus(next) {
    if (next === status) return;
    status = next;
    root.dataset.status = next;
    if (next !== 'working') lastMark = next;
    root.style.setProperty('--ll-mark', next === 'error' ? o.errorColor : o.doneColor);
    root.style.setProperty('--ll-mark-glow', o.glowColor || (next === 'error' ? o.errorColor : o.doneColor));
    markCells.forEach((cell, i) => cell.toggleAttribute('data-on', marks[lastMark].includes(i)));
    root.querySelectorAll('.lattice-loader__text').forEach((el) => el.toggleAttribute('data-active', el.dataset.for === next));
    clearInterval(interval);
    interval = null;
    if (o.elapsed != null) paint(Math.round(o.elapsed * 10));
    else if (next === 'working') {
      const startedAt = performance.now();
      paint(0);
      interval = setInterval(() => paint(Math.floor((performance.now() - startedAt) / 100)), 100);
    }
    sr.textContent = next === 'working' ? `${o.label}, in progress` : `${next === 'done' ? o.doneLabel : o.errorLabel}${o.showTimer ? ` ${spoken(ds)}` : ''}`;
  }

  setStatus(o.status);
  return { setStatus, destroy() { clearInterval(interval); host.replaceChildren(); } };
}
