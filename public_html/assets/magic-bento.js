// MagicBento (Vanilla ES Module Edition)
// Adapted from React Bits (https://reactbits.dev)

export const THEMES = {
  dark: {
    '--mb-surface': 'linear-gradient(180deg, #1a1820 0%, #121116 100%)',
    '--mb-edge': 'rgba(255, 255, 255, 0.07)',
    '--mb-highlight': 'rgba(255, 255, 255, 0.06)',
    '--mb-shadow': '0 24px 48px -28px rgba(0, 0, 0, 0.85), 0 8px 18px -12px rgba(0, 0, 0, 0.6)',
    '--mb-tile': 'linear-gradient(180deg, #3a3644 0%, #27242f 100%)',
    '--mb-tile-edge': 'rgba(255, 255, 255, 0.07)',
    '--mb-tile-highlight': 'rgba(255, 255, 255, 0.12)',
    '--mb-tile-shadow': '0 4px 10px -4px rgba(0, 0, 0, 0.7)',
    '--mb-well': 'rgba(255, 255, 255, 0.03)',
    '--mb-well-edge': 'rgba(255, 255, 255, 0.06)',
    '--mb-ink': '#f4f4f5',
    '--mb-muted': 'rgba(244, 244, 245, 0.6)',
    '--mb-faint': 'rgba(244, 244, 245, 0.3)',
    '--mb-line': 'rgba(244, 244, 245, 0.1)',
    '--mb-secondary': '#a1a1aa',
    '--mb-secondary-ink': '#121016',
    '--mb-cursor-stroke': 'rgba(18, 16, 22, 0.9)',
    '--mb-ring': 'rgba(18, 16, 22, 0.85)',
    '--mb-focus': 'rgba(244, 244, 245, 0.5)',
    '--mb-glow-alpha': '0.85',
    '--mb-spot-alpha': '0.07'
  },
  light: {
    '--mb-surface': 'linear-gradient(180deg, #ffffff 0%, #f7f7f9 100%)',
    '--mb-edge': 'rgba(24, 24, 27, 0.08)',
    '--mb-highlight': 'rgba(255, 255, 255, 1)',
    '--mb-shadow': '0 24px 48px -30px rgba(24, 24, 27, 0.28), 0 8px 18px -14px rgba(24, 24, 27, 0.16)',
    '--mb-tile': 'linear-gradient(180deg, #ffffff 0%, #f6f6f8 100%)',
    '--mb-tile-edge': 'rgba(24, 24, 27, 0.08)',
    '--mb-tile-highlight': 'rgba(255, 255, 255, 1)',
    '--mb-tile-shadow': '0 4px 10px -5px rgba(24, 24, 27, 0.22)',
    '--mb-well': 'rgba(24, 24, 27, 0.025)',
    '--mb-well-edge': 'rgba(24, 24, 27, 0.06)',
    '--mb-ink': '#18181b',
    '--mb-muted': 'rgba(24, 24, 27, 0.6)',
    '--mb-faint': 'rgba(24, 24, 27, 0.3)',
    '--mb-line': 'rgba(24, 24, 27, 0.08)',
    '--mb-secondary': '#71717a',
    '--mb-secondary-ink': '#ffffff',
    '--mb-cursor-stroke': '#ffffff',
    '--mb-ring': '#ffffff',
    '--mb-focus': 'rgba(24, 24, 27, 0.4)',
    '--mb-glow-alpha': '0.5',
    '--mb-spot-alpha': '0.035'
  }
};

const INK = { dark: [244, 244, 245], light: [24, 24, 27] };
const MIN_CELL = 150;
const MIN_PAIR = 200;
const STAGGER = 80;
const TILT = 6;
const MAGNET = 6;

export const DEFAULT_ITEMS = [
  { title: 'Analytics', description: 'Track user behavior', visual: 'analytics' },
  { title: 'Dashboard', description: 'Centralized data view', visual: 'dashboard' },
  {
    title: 'Collaboration',
    description: 'Work together seamlessly',
    visual: 'collaboration',
    colSpan: 2,
    rowSpan: 2
  },
  { title: 'Automation', description: 'Streamline workflows', visual: 'automation', colSpan: 2, rowSpan: 2 },
  { title: 'Integration', description: 'Connect favorite tools', visual: 'integration' },
  { title: 'Security', description: 'Enterprise-grade protection', visual: 'security' }
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const parseRgb = value => {
  if (!value) return null;
  const text = String(value).trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, digit => digit + digit) : hex[1];
    return [0, 2, 4].map(index => parseInt(full.slice(index, index + 2), 16));
  }
  const numbers = text.match(/[\d.]+/g);
  if (numbers && numbers.length >= 3 && /^(rgba?\(|[\d.\s,]+$)/i.test(text)) {
    return numbers.slice(0, 3).map(channel => clamp(Math.round(parseFloat(channel)), 0, 255));
  }
  return null;
};

const inkFor = rgb => {
  const [r, g, b] = rgb.map(channel => channel / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#121016' : '#ffffff';
};

const CHART = [3.1, 3.8, 3.5, 4.9, 4.4, 5.8, 5.3, 6.9, 6.5, 8.2, 9.4, 12.4];

const curve = (values, width, height) => {
  const top = 6;
  const bottom = 2;
  const low = Math.min(...values) * 0.7;
  const high = Math.max(...values);
  const points = values.map((value, index) => [
    (index / (values.length - 1)) * width,
    top + (1 - (value - low) / (high - low)) * (height - top - bottom)
  ]);
  const count = points.length;
  const slopes = [];
  for (let i = 0; i < count - 1; i++) {
    slopes.push((points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]));
  }
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === count - 1) return slopes[count - 2];
    return slopes[i - 1] * slopes[i] > 0 ? (slopes[i - 1] + slopes[i]) / 2 : 0;
  });
  for (let i = 0; i < count - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const a = tangents[i] / slopes[i];
    const b = tangents[i + 1] / slopes[i];
    const length = a * a + b * b;
    if (length > 9) {
      const scale = 3 / Math.sqrt(length);
      tangents[i] = scale * a * slopes[i];
      tangents[i + 1] = scale * b * slopes[i];
    }
  }
  let line = `M${points[0][0].toFixed(2)},${points[0][1].toFixed(2)}`;
  const samples = [];
  for (let i = 0; i < count - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const third = (x1 - x0) / 3;
    const c1 = [x0 + third, y0 + tangents[i] * third];
    const c2 = [x1 - third, y1 - tangents[i + 1] * third];
    line += ` C${c1[0].toFixed(2)},${c1[1].toFixed(2)} ${c2[0].toFixed(2)},${c2[1].toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)}`;
    for (let step = 0; step < 12; step++) {
      const t = step / 12;
      const u = 1 - t;
      samples.push([
        u * u * u * x0 + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * x1,
        u * u * u * y0 + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * y1
      ]);
    }
  }
  samples.push(points[count - 1]);
  const area = `${line} L${width.toFixed(2)},${height.toFixed(2)} L0,${height.toFixed(2)} Z`;
  return { line, area, samples };
};

const sampleAt = (samples, x) => {
  let index = 1;
  while (index < samples.length - 1 && samples[index][0] < x) index++;
  const [x0, y0] = samples[index - 1];
  const [x1, y1] = samples[index];
  const t = x1 === x0 ? 0 : clamp((x - x0) / (x1 - x0), 0, 1);
  return y0 + (y1 - y0) * t;
};

// SVG Visual Builders
const ARROW_SVG = `
  <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true">
    <path
      d="M2.2 1.6 13.4 9.9c.5.4.3 1.2-.4 1.3l-4.6.6-2.2 4.2c-.3.6-1.2.5-1.4-.1L1.2 2.4c-.2-.6.5-1.1 1-.8Z"
      stroke-width="1.2"
      stroke-linejoin="round"
    />
  </svg>
`;

const ICONS = {
  gitBranch: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>',
  tick: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  slack: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 15a2 2 0 1 1-2-2h2v2zm1 0a2 2 0 1 1 2 2v-5a2 2 0 0 1-2-2 2 2 0 0 1-2 2v3h2zm2-7a2 2 0 1 1 2-2v2H9zm0 1a2 2 0 1 1-2 2h5a2 2 0 0 1 2-2 2 2 0 0 1-2-2H9v2zm7 2a2 2 0 1 1 2 2h-2v-2zm-1 0a2 2 0 1 1-2-2v5a2 2 0 0 1 2 2 2 2 0 0 1 2-2v-3h-2zm-2 7a2 2 0 1 1-2 2v-2h2zm0-1a2 2 0 1 1 2-2h-5a2 2 0 0 1-2 2 2 2 0 0 1 2 2h5v-2z"/></svg>',
  github: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" clip-rule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"/></svg>',
  figma: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 5.5A3.5 3.5 0 0 1 8.5 2H12v7H8.5A3.5 3.5 0 0 1 5 5.5z"/><path d="M12 2h3.5a3.5 3.5 0 1 1 0 7H12V2z"/><path d="M12 12.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0z"/><path d="M5 19.5A3.5 3.5 0 0 1 8.5 16H12v3.5a3.5 3.5 0 1 1-7 0z"/><path d="M5 12.5A3.5 3.5 0 0 1 8.5 9H12v7H8.5A3.5 3.5 0 0 1 5 12.5z"/></svg>',
  notion: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.98-.7-2.054-.607L3.197 2.435c-.466.046-.56.28-.373.466zm.933 3.686v13.682c0 .7.373.933 1.166.886l14.195-.84c.793-.046.933-.513.933-1.12V6.914c0-.606-.233-.886-.746-.84l-14.755.886c-.56.047-.793.327-.793.934zm13.497 1.073c.093.373 0 .746-.374.793l-.746.14c-.373.047-.56.28-.56.653v8.864c-.42.233-.84.373-1.26.373-.7 0-1.073-.327-1.633-1.026l-4.76-7.465v7.279c0 .513.233.746.84.793l.886.093v.793l-3.36-.046v-.794l.794-.14c.42-.093.56-.373.56-.746V9.897c0-.42-.14-.653-.607-.7l-.886-.093v-.793l3.313.046 4.9 7.465V9.757c0-.513-.233-.746-.84-.793l-.84-.093v-.794l3.127.047v.84z"/></svg>',
  sparkles: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/></svg>',
  key: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15.5 8.5 2 2m-2-2 2-2m-2 2H21m-9 3.5a6.5 6.5 0 1 1 0-7 6.5 6.5 0 0 1 0 7Z"/></svg>',
  fingerprint: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12C2 6.5 6.5 2 12 2a10 10 0 0 1 8 4"/><path d="M5 19.5C5.5 18 6 15 6 12c0-.7.1-1.4.3-2"/><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .2-4 .2-4 0-5.5-4.5-10-10-10"/></svg>'
};

export const VISUALS = {
  analytics(container) {
    container.innerHTML = `
      <div class="magic-bento__chart">
        <div class="magic-bento__figure">
          <span class="magic-bento__figure-value">12.4k</span>
          <span class="magic-bento__figure-note">+18%</span>
        </div>
        <div class="magic-bento__plot">
          <svg viewBox="0 0 200 80" aria-hidden="true" preserveAspectRatio="none">
            <path class="magic-bento__chart-area" d=""></path>
            <path class="magic-bento__chart-line" d="" pathLength="1"></path>
          </svg>
          <span class="magic-bento__scrub">
            <span class="magic-bento__scrub-dot"></span>
          </span>
        </div>
      </div>
    `;
    const chart = container.querySelector('.magic-bento__chart');
    const plot = container.querySelector('.magic-bento__plot');
    const svg = plot?.querySelector('svg');
    const area = svg?.querySelector('.magic-bento__chart-area');
    const line = svg?.querySelector('.magic-bento__chart-line');
    const scrub = plot?.querySelector('.magic-bento__scrub');
    const dot = scrub?.querySelector('.magic-bento__scrub-dot');
    const val = container.querySelector('.magic-bento__figure-value');
    const note = container.querySelector('.magic-bento__figure-note');

    let shape = null;
    const updateSize = () => {
      const w = plot?.clientWidth || 200;
      const h = plot?.clientHeight || 80;
      if (w > 4 && h > 4) {
        shape = curve(CHART, w, h);
        svg?.setAttribute('viewBox', `0 0 ${w} ${h}`);
        area?.setAttribute('d', shape.area);
        line?.setAttribute('d', shape.line);
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (plot) ro.observe(plot);

    const onPointer = e => {
      if (!shape || !plot) return;
      const rect = plot.getBoundingClientRect();
      const x = clamp(e.clientX - rect.left, 0, rect.width);
      const y = sampleAt(shape.samples, x);
      const pos = (x / Math.max(1, rect.width)) * (CHART.length - 1);
      const idx = Math.floor(pos);
      const nxt = Math.min(CHART.length - 1, idx + 1);
      const value = CHART[idx] + (CHART[nxt] - CHART[idx]) * (pos - idx);
      chart.dataset.scrub = '';
      if (scrub) scrub.style.transform = `translateX(${x.toFixed(1)}px)`;
      if (dot) dot.style.transform = `translateY(${y.toFixed(1)}px)`;
      if (val) val.textContent = `${value.toFixed(1)}k`;
      if (note) note.textContent = `Oct ${Math.round(pos) + 1}`;
    };

    const onLeave = () => {
      if (chart) delete chart.dataset.scrub;
      if (val) val.textContent = `${CHART[CHART.length - 1].toFixed(1)}k`;
      if (note) note.textContent = '+18%';
    };

    chart?.addEventListener('pointermove', onPointer);
    chart?.addEventListener('pointerdown', onPointer);
    chart?.addEventListener('pointerleave', onLeave);
  },

  dashboard(container) {
    const BARS = [42, 58, 49, 71, 63, 88, 76];
    const maxBar = Math.max(...BARS);
    const barsHtml = BARS.map((h, i) =>
      `<span class="magic-bento__bar" ${h === maxBar ? 'data-peak=""' : ''} style="--h: ${h / 100}; --i: ${i};"></span>`
    ).join('');
    container.innerHTML = `
      <div class="magic-bento__bars">
        <div class="magic-bento__figure">
          <span class="magic-bento__figure-value">$48.2k</span>
          <span class="magic-bento__figure-note">Weekly</span>
        </div>
        <div class="magic-bento__bars-plot">
          ${barsHtml}
        </div>
      </div>
    `;
  },

  collaboration(container) {
    container.innerHTML = `
      <div class="magic-bento__collab magic-bento__well">
        <span class="magic-bento__doc-title">Launch plan</span>
        <div class="magic-bento__lines">
          <span class="magic-bento__line" style="--w: 92%;"></span>
          <span class="magic-bento__line" style="--w: 78%;"></span>
          <span class="magic-bento__line" style="--w: 86%;"></span>
          <span class="magic-bento__line" style="--w: 44%;"></span>
          <span class="magic-bento__line magic-bento__line--gap" style="--w: 88%;"></span>
          <span class="magic-bento__line" style="--w: 70%;">
            <span class="magic-bento__selection" style="--from: 18%; --span: 58%;">
              <span class="magic-bento__caret"></span>
            </span>
          </span>
          <span class="magic-bento__line" style="--w: 82%;"></span>
        </div>
        <span class="magic-bento__cursor magic-bento__cursor--primary" style="--x: 58%; --y: 52%; --i: 0; --path: magic-bento-path-a;">
          ${ARROW_SVG}
          <span class="magic-bento__cursor-name">Maya</span>
        </span>
        <span class="magic-bento__cursor magic-bento__cursor--secondary" style="--x: 30%; --y: 24%; --i: 1; --path: magic-bento-path-b;">
          ${ARROW_SVG}
          <span class="magic-bento__cursor-name">Leo</span>
        </span>
      </div>
    `;
  },

  automation(container) {
    const STEPS = [
      { label: 'Install', time: '8s' },
      { label: 'Build', time: '12s' },
      { label: 'Test', time: '48s' },
      { label: 'Deploy', time: '9s' }
    ];
    const stepsHtml = STEPS.map((s, i) => `
      <li class="magic-bento__step" style="--i: ${i};">
        <span class="magic-bento__status">
          <span class="magic-bento__pending"></span>
          <span class="magic-bento__spinner"></span>
          <span class="magic-bento__done">${ICONS.tick}</span>
        </span>
        ${s.label}
        <span class="magic-bento__step-time">${s.time}</span>
      </li>
    `).join('');

    container.innerHTML = `
      <div class="magic-bento__flow" style="--n: ${STEPS.length};">
        <div class="magic-bento__flow-trigger magic-bento__tile">
          <span class="magic-bento__flow-glyph">${ICONS.gitBranch}</span>
          <span class="magic-bento__flow-copy">
            <span class="magic-bento__flow-name">Push to main</span>
            <span class="magic-bento__flow-meta magic-bento__flow-hash">a1c9f3e</span>
          </span>
        </div>
        <ol class="magic-bento__steps magic-bento__well">
          <span class="magic-bento__rail" aria-hidden="true">
            <span class="magic-bento__rail-fill"></span>
          </span>
          ${stepsHtml}
        </ol>
      </div>
    `;
  },

  integration(container) {
    const APPS = [
      { icon: ICONS.slack, x: '17%', y: '24%' },
      { icon: ICONS.github, x: '83%', y: '24%' },
      { icon: ICONS.figma, x: '17%', y: '78%' },
      { icon: ICONS.notion, x: '83%', y: '78%' }
    ];
    const lines = APPS.map(a =>
      `<line x1="${parseFloat(a.x)}" y1="${parseFloat(a.y)}" x2="50" y2="51" pathLength="1"></line>`
    ).join('');
    const packets = APPS.map((a, i) =>
      `<span class="magic-bento__packet" style="--x: ${a.x}; --y: ${a.y}; --i: ${i};"></span>`
    ).join('');
    const nodes = APPS.map((a, i) =>
      `<span class="magic-bento__hub-node magic-bento__tile" style="--x: ${a.x}; --y: ${a.y}; --s: 26px; --i: ${i + 1};">${a.icon}</span>`
    ).join('');

    container.innerHTML = `
      <div class="magic-bento__hub">
        <svg class="magic-bento__hub-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          ${lines}
        </svg>
        ${packets}
        ${nodes}
        <span class="magic-bento__hub-node magic-bento__tile" style="--x: 50%; --y: 51%; --s: 34px; --i: 0;">
          ${ICONS.sparkles}
        </span>
      </div>
    `;
  },

  security(container) {
    container.innerHTML = `
      <div class="magic-bento__shield">
        <div class="magic-bento__setting magic-bento__tile">
          ${ICONS.key}
          <span class="magic-bento__setting-label">SSO</span>
          <span class="magic-bento__switch" style="--i: 0;"></span>
        </div>
        <div class="magic-bento__setting magic-bento__tile">
          ${ICONS.fingerprint}
          <span class="magic-bento__setting-label">2FA</span>
          <span class="magic-bento__switch" style="--i: 1;"></span>
        </div>
      </div>
    `;
  }
};

const REPLAY = new Set([
  'magic-bento-draw',
  'magic-bento-fade',
  'magic-bento-grow',
  'magic-bento-pop',
  'magic-bento-select',
  'magic-bento-wait',
  'magic-bento-run',
  'magic-bento-check',
  'magic-bento-rail',
  'magic-bento-switch-track',
  'magic-bento-switch-knob'
]);

const FLOW = new Set([
  'magic-bento-wait',
  'magic-bento-run',
  'magic-bento-check',
  'magic-bento-rail',
  'magic-bento-fade'
]);

const finite = anim => {
  const timing = anim.effect?.getTiming?.();
  return timing ? timing.iterations !== Infinity : false;
};

const nameOf = anim => anim.animationName || '';

/**
 * Attaches MagicBento interactive lighting, 3D tilt, borders, and waves to existing cards.
 */
export function attachMagicBento(container, options = {}) {
  const root = typeof container === 'string' ? document.querySelector(container) : container;
  if (!root) return null;

  const cardSelector = options.cardSelector || '.magic-bento__card, .card, .dash-card, .dash-metric, [data-magic-bento-card]';
  const currentDocTheme = (typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light') ? 'light' : 'dark';
  const palette = options.theme || currentDocTheme;
  const glow = parseRgb(options.glowColor) ?? INK[palette];
  const accent = glow;

  const settings = {
    enableBorderGlow: options.enableBorderGlow !== false,
    enableSpotlight: options.enableSpotlight !== false,
    spotlightRadius: Math.max(40, options.spotlightRadius || 300),
    enableStars: Boolean(options.enableStars),
    particleCount: clamp(Math.round(options.particleCount || 24), 0, 120),
    enableTilt: Boolean(options.enableTilt),
    enableMagnetism: Boolean(options.enableMagnetism),
    clickEffect: options.clickEffect !== false,
    disableAnimations: Boolean(options.disableAnimations),
    glow
  };

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const motion = !settings.disableAnimations && !reduced;
  if (motion) root.dataset.motion = '';

  const themeVars = THEMES[palette];
  for (const [k, v] of Object.entries(themeVars)) {
    root.style.setProperty(k, v);
  }
  root.style.setProperty('--mb-glow-rgb', glow.join(', '));
  root.style.setProperty('--mb-accent-rgb', accent.join(', '));
  root.style.setProperty('--mb-accent-ink', inkFor(accent));
  root.style.setProperty('--mb-spot-size', `${settings.spotlightRadius}px`);
  root.style.setProperty('--mb-border-size', `${Math.round(settings.spotlightRadius * 0.75)}px`);

  const cardElements = Array.from(root.querySelectorAll(cardSelector));
  const states = [];
  const starCanvases = [];

  cardElements.forEach((card, index) => {
    card.classList.add('magic-bento-effect');
    if (!card.querySelector('.magic-bento__light')) {
      const light = document.createElement('span');
      light.className = 'magic-bento__light';
      card.prepend(light);
    }
    if (!card.querySelector('.magic-bento__rim')) {
      const rim = document.createElement('span');
      rim.className = 'magic-bento__rim';
      card.appendChild(rim);
    }
    if (!card.querySelector('.magic-bento__border')) {
      const border = document.createElement('span');
      border.className = 'magic-bento__border';
      card.appendChild(border);
    }
    if (settings.enableStars && !card.querySelector('.magic-bento__stars')) {
      const canvas = document.createElement('canvas');
      canvas.className = 'magic-bento__stars';
      canvas.setAttribute('aria-hidden', 'true');
      card.appendChild(canvas);
      starCanvases[index] = canvas;
    }
  });

  const pointer = { x: -1e5, y: -1e5, inside: false, down: -1 };
  const light = { x: -1e5, y: -1e5, near: 0, ready: false };
  const wave = { x: 0, y: 0, t: -1, duration: 1.1, reach: 800 };
  let rects = [];
  let bounds = null;
  let dirty = true;
  let raf = 0;
  let last = 0;
  let visible = true;
  const lastFlow = [];

  const stateFor = index => {
    if (!states[index]) {
      states[index] = {
        hot: 0,
        rx: 0,
        ry: 0,
        tx: 0,
        ty: 0,
        vrx: 0,
        vry: 0,
        vtx: 0,
        vty: 0,
        press: 1,
        vpress: 0,
        stars: 0,
        particles: null,
        active: false,
        written: {}
      };
    }
    return states[index];
  };

  const write = (element, state, name, value) => {
    if (state.written[name] === value) return;
    state.written[name] = value;
    element.style.setProperty(name, value);
  };

  const measure = () => {
    dirty = false;
    bounds = root.getBoundingClientRect();
    rects = cardElements.map(el => (el ? el.getBoundingClientRect() : null));
  };

  const startWave = (x, y, duration) => {
    if (!motion || !bounds) return;
    wave.x = x;
    wave.y = y;
    wave.t = 0;
    wave.duration = duration;
    wave.reach =
      Math.max(
        Math.hypot(x - bounds.left, y - bounds.top),
        Math.hypot(x - bounds.right, y - bounds.top),
        Math.hypot(x - bounds.left, y - bounds.bottom),
        Math.hypot(x - bounds.right, y - bounds.bottom)
      ) + 140;
  };

  const replay = (card, filter) => {
    if (!motion || !card.getAnimations) return;
    for (const anim of card.getAnimations({ subtree: true })) {
      if (!filter.has(nameOf(anim)) || !finite(anim)) continue;
      const target = anim.effect instanceof KeyframeEffect ? anim.effect.target : null;
      if (target instanceof Element && target.classList.contains('magic-bento__cursor')) continue;
      anim.currentTime = 0;
      anim.play();
    }
  };

  const frame = now => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    if (dirty) measure();
    let busy = false;

    const margin = settings.spotlightRadius * 0.5;
    const near =
      pointer.inside &&
      bounds &&
      pointer.x > bounds.left - margin &&
      pointer.x < bounds.right + margin &&
      pointer.y > bounds.top - margin &&
      pointer.y < bounds.bottom + margin
        ? 1
        : 0;

    if (!light.ready && near) {
      light.x = pointer.x;
      light.y = pointer.y;
      light.ready = true;
    }
    const follow = 1 - Math.exp(-dt / 0.05);
    light.x += (pointer.x - light.x) * follow;
    light.y += (pointer.y - light.y) * follow;
    const fade = 1 - Math.exp(-dt / (near > light.near ? 0.12 : 0.4));
    light.near += (near - light.near) * fade;
    if (Math.abs(near - light.near) < 0.002) light.near = near;
    else busy = true;
    if (Math.abs(pointer.x - light.x) + Math.abs(pointer.y - light.y) > 0.3) busy = true;

    let waveRadius = 0;
    let waveAlpha = 0;
    if (wave.t >= 0) {
      wave.t += dt;
      const progress = Math.min(1, wave.t / wave.duration);
      waveRadius = wave.reach * (1 - Math.pow(1 - progress, 2.2));
      waveAlpha = Math.pow(1 - progress, 1.3);
      if (progress >= 1) {
        wave.t = -1;
        waveAlpha = 0;
      } else busy = true;
    }

    cardElements.forEach((card, index) => {
      const rect = rects[index];
      if (!card || !rect) return;
      const state = stateFor(index);
      const lx = light.x - rect.left;
      const ly = light.y - rect.top;
      const px = pointer.x - rect.left;
      const py = pointer.y - rect.top;
      const inside = pointer.inside && px >= 0 && py >= 0 && px <= rect.width && py <= rect.height;

      if (inside !== state.active) {
        state.active = inside;
        if (inside) {
          card.dataset.active = '';
          if (now - (lastFlow[index] || -1e9) > 3200 && card.querySelector('.magic-bento__steps')) {
            lastFlow[index] = now;
            replay(card, FLOW);
          }
        } else delete card.dataset.active;
      }

      const hotTarget = inside && settings.enableSpotlight ? 1 : 0;
      state.hot += (hotTarget - state.hot) * (1 - Math.exp(-dt / (hotTarget > state.hot ? 0.14 : 0.32)));
      if (Math.abs(hotTarget - state.hot) < 0.002) state.hot = hotTarget;
      else busy = true;

      const u = clamp(px / Math.max(1, rect.width), 0, 1) - 0.5;
      const v = clamp(py / Math.max(1, rect.height), 0, 1) - 0.5;
      const tilt = inside && settings.enableTilt && motion;
      const magnet = inside && settings.enableMagnetism && motion;
      const targets = [
        tilt ? -v * 2 * TILT : 0,
        tilt ? u * 2 * TILT : 0,
        magnet ? u * 2 * MAGNET : 0,
        magnet ? v * 2 * MAGNET : 0
      ];
      const keys = [
        ['rx', 'vrx'],
        ['ry', 'vry'],
        ['tx', 'vtx'],
        ['ty', 'vty']
      ];
      const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
      const h = dt / steps;
      keys.forEach(([key, velocity], k) => {
        for (let step = 0; step < steps; step++) {
          state[velocity] += (170 * (targets[k] - state[key]) - 20 * state[velocity]) * h;
          state[key] += state[velocity] * h;
        }
        if (Math.abs(targets[k] - state[key]) < 0.002 && Math.abs(state[velocity]) < 0.01) {
          state[key] = targets[k];
          state[velocity] = 0;
        } else busy = true;
      });

      const pressTarget = pointer.down === index && settings.clickEffect && motion ? 0.985 : 1;
      for (let step = 0; step < steps; step++) {
        state.vpress += (420 * (pressTarget - state.press) - 28 * state.vpress) * h;
        state.press += state.vpress * h;
      }
      if (Math.abs(pressTarget - state.press) < 0.0002 && Math.abs(state.vpress) < 0.001) {
        state.press = pressTarget;
        state.vpress = 0;
      } else busy = true;

      write(card, state, '--mb-x', `${lx.toFixed(1)}px`);
      write(card, state, '--mb-y', `${ly.toFixed(1)}px`);
      write(card, state, '--mb-near', (settings.enableBorderGlow ? light.near : 0).toFixed(3));
      write(card, state, '--mb-hot', state.hot.toFixed(3));
      write(card, state, '--mb-rx', `${state.rx.toFixed(3)}deg`);
      write(card, state, '--mb-ry', `${state.ry.toFixed(3)}deg`);
      write(card, state, '--mb-tx', `${state.tx.toFixed(2)}px`);
      write(card, state, '--mb-ty', `${state.ty.toFixed(2)}px`);
      write(card, state, '--mb-press', state.press.toFixed(4));
      write(card, state, '--mb-wx', `${(wave.x - rect.left).toFixed(1)}px`);
      write(card, state, '--mb-wy', `${(wave.y - rect.top).toFixed(1)}px`);
      write(card, state, '--mb-wr', `${waveRadius.toFixed(1)}px`);
      write(card, state, '--mb-wa', waveAlpha.toFixed(3));
    });

    if (busy && visible) raf = requestAnimationFrame(frame);
  };

  const wake = () => {
    if (raf || !visible) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  const cardIndex = target => {
    if (!(target instanceof Element)) return -1;
    const card = target.closest(cardSelector);
    return card instanceof HTMLElement ? cardElements.indexOf(card) : -1;
  };

  const onPointerMove = event => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.inside = true;
    wake();
  };

  const onPointerOut = event => {
    if (event.relatedTarget) return;
    pointer.inside = false;
    pointer.down = -1;
    wake();
  };

  const onPointerDown = event => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.inside = true;
    pointer.down = cardIndex(event.target);
    wake();
  };

  const release = () => {
    if (pointer.down < 0) return;
    pointer.down = -1;
    wake();
  };

  const onClick = event => {
    const index = cardIndex(event.target);
    const card = cardElements[index];
    if (!card) return;
    if (settings.clickEffect) {
      if (dirty) measure();
      startWave(event.clientX, event.clientY, 1.1);
      replay(card, REPLAY);
      lastFlow[index] = performance.now();
    }
    wake();
  };

  const onScroll = () => {
    dirty = true;
    wake();
  };

  const resizeObserver = new ResizeObserver(() => {
    dirty = true;
    wake();
  });
  resizeObserver.observe(root);

  const visibility = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting);
    if (visible) {
      dirty = true;
      wake();
    }
  });
  visibility.observe(root);

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointerup', release, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  window.addEventListener('resize', onScroll, { passive: true });
  document.addEventListener('pointerout', onPointerOut);
  root.addEventListener('click', onClick);

  measure();
  wake();

  const controller = {
    wake,
    setTheme(theme) {
      const p = theme === 'light' ? 'light' : 'dark';
      const g = parseRgb(options.glowColor) ?? INK[p];
      for (const [k, v] of Object.entries(THEMES[p])) {
        root.style.setProperty(k, v);
      }
      root.style.setProperty('--mb-glow-rgb', g.join(', '));
      root.style.setProperty('--mb-accent-rgb', g.join(', '));
      root.style.setProperty('--mb-accent-ink', inkFor(g));
      dirty = true;
      wake();
    },
    destroy() {
      themeObserver?.disconnect();
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      visibility.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('pointerout', onPointerOut);
      root.removeEventListener('click', onClick);
    }
  };

  const themeObserver = (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.documentElement)
    ? new MutationObserver(() => {
        const nextTheme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
        controller.setTheme(nextTheme);
      })
    : null;
  if (themeObserver && document.documentElement) {
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  return controller;
}

/**
 * Mounts a full standalone MagicBento grid from React Bits.
 */
export function mountMagicBento(container, options = {}) {
  const root = typeof container === 'string' ? document.querySelector(container) : container;
  if (!root) return null;

  const items = options.items || DEFAULT_ITEMS;
  const columns = Math.max(1, Math.round(options.columns || 4));
  const rowHeight = options.rowHeight || 200;
  const gap = Math.max(0, options.gap ?? 12);
  const radius = Math.max(0, options.radius ?? 20);
  const theme = options.theme === 'light' ? 'light' : 'dark';
  const glow = parseRgb(options.glowColor) ?? INK[theme];
  const accent = glow;
  const spotlightRadius = Math.max(40, options.spotlightRadius || 300);

  root.className = `magic-bento ${options.className || ''}`.trim();
  if (options.textAutoHide !== false) root.dataset.autohide = '';
  if (!options.disableAnimations) root.dataset.motion = '';
  if (options.intro !== false && !options.disableAnimations) root.dataset.intro = '';

  for (const [k, v] of Object.entries(THEMES[theme])) {
    root.style.setProperty(k, v);
  }
  root.style.setProperty('--mb-glow-rgb', glow.join(', '));
  root.style.setProperty('--mb-accent-rgb', accent.join(', '));
  root.style.setProperty('--mb-accent-ink', inkFor(accent));
  root.style.setProperty('--mb-radius', `${radius}px`);
  root.style.setProperty('--mb-inner-radius', `${Math.round(clamp(radius * 0.5, 6, 12))}px`);
  root.style.setProperty('--mb-pad', `${Math.round(clamp(radius * 0.85, 14, 20))}px`);
  root.style.setProperty('--mb-spot-size', `${spotlightRadius}px`);
  root.style.setProperty('--mb-border-size', `${Math.round(spotlightRadius * 0.75)}px`);
  root.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
  root.style.gridAutoRows = `${rowHeight}px`;
  root.style.gap = `${gap}px`;

  // Render cards
  root.innerHTML = '';
  items.forEach((item, index) => {
    const entry = item ?? {};
    const colSpan = Math.min(columns, Math.max(1, Math.round(entry.colSpan ?? 1)));
    const rowSpan = Math.max(1, Math.round(entry.rowSpan ?? 1));
    const clickable = Boolean(entry.href || entry.onClick || options.onItemClick);

    const cell = document.createElement('div');
    cell.className = 'magic-bento__cell';
    cell.style.gridColumn = `span ${colSpan}`;
    cell.style.gridRow = `span ${rowSpan}`;

    const card = entry.href ? document.createElement('a') : document.createElement('div');
    card.className = 'magic-bento__card';
    if (clickable) {
      card.dataset.clickable = '';
      if (!entry.href) {
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        if (entry.title) card.setAttribute('aria-label', entry.title);
      }
    }
    if (entry.href) {
      card.href = entry.href;
      if (entry.target) card.target = entry.target;
      if (entry.rel) card.rel = entry.rel;
    }

    card.innerHTML = `
      ${entry.image ? `<img class="magic-bento__image" src="${entry.image}" alt="" draggable="false">` : ''}
      ${entry.image ? '<span class="magic-bento__scrim"></span>' : ''}
      ${options.enableSpotlight !== false ? '<span class="magic-bento__light"></span>' : ''}
      ${options.enableStars ? '<canvas class="magic-bento__stars" aria-hidden="true"></canvas>' : ''}
      <div class="magic-bento__content">
        ${entry.content ? '' : `
          ${(entry.icon || entry.label) ? `
            <div class="magic-bento__header">
              ${entry.icon ? `<span class="magic-bento__icon">${entry.icon}</span>` : ''}
              ${entry.label ? `<span class="magic-bento__label">${entry.label}</span>` : ''}
            </div>
          ` : ''}
          <div class="magic-bento__visual" aria-hidden="true"></div>
          ${(entry.title || entry.description) ? `
            <div class="magic-bento__text">
              ${entry.title ? `<h3 class="magic-bento__title">${entry.title}</h3>` : ''}
              ${entry.description ? `<p class="magic-bento__description">${entry.description}</p>` : ''}
            </div>
          ` : ''}
        `}
      </div>
      <span class="magic-bento__rim"></span>
      <span class="magic-bento__border"></span>
    `;

    if (entry.content) {
      const contentEl = card.querySelector('.magic-bento__content');
      if (contentEl) {
        if (typeof entry.content === 'string') contentEl.innerHTML = entry.content;
        else if (entry.content instanceof Node) contentEl.appendChild(entry.content);
      }
    } else if (entry.visual) {
      const visualEl = card.querySelector('.magic-bento__visual');
      if (visualEl) {
        if (typeof entry.visual === 'string' && VISUALS[entry.visual]) {
          VISUALS[entry.visual](visualEl);
        } else if (entry.visual instanceof Node) {
          visualEl.appendChild(entry.visual);
        }
      }
    }

    if (clickable) {
      const handler = e => {
        entry.onClick?.(e);
        options.onItemClick?.(entry, index);
      };
      card.addEventListener('click', handler);
      card.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handler(e);
        }
      });
    }

    cell.appendChild(card);
    root.appendChild(cell);
  });

  return attachMagicBento(root, {
    ...options,
    cardSelector: '.magic-bento__card'
  });
}

export default mountMagicBento;
