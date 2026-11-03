// PillNav - React Bits (Vanilla ES Module edition for LifeOS)
// Adapted from React Bits (https://reactbits.dev). Reference source: components/PillNav/PillNav.jsx.
// Ported subset: pill items with fill hover and a dot indicator. Glide, collapse, logo and the
// menu panel are left out; the mobile drawer is handled by mobile-nav.js.

export const THEMES = {
  dark: {
    '--pn-surface': 'rgba(38, 35, 46, 0.66)',
    '--pn-solid': '#26232e',
    '--pn-edge': 'rgba(255, 255, 255, 0.08)',
    '--pn-rim': 'rgba(255, 255, 255, 0.07)',
    '--pn-shadow': '0 22px 44px -20px rgba(0, 0, 0, 0.8), 0 6px 16px -8px rgba(0, 0, 0, 0.5)',
    '--pn-text': 'rgba(244, 244, 245, 0.64)',
    '--pn-strong': '#f4f4f5',
    '--pn-pill': 'linear-gradient(180deg, #ffffff 0%, #ebebf0 100%)',
    '--pn-pill-ink': '#121016',
    '--pn-pill-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 6px 16px -6px rgba(0, 0, 0, 0.6)',
    '--pn-dot': '#f4f4f5',
    '--pn-ring': 'rgba(244, 244, 245, 0.55)',
    '--pn-tile': 'linear-gradient(180deg, #3a3644 0%, #27242f 100%)',
    '--pn-tile-rim':
      'inset 0 0 0 1px rgba(255, 255, 255, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 4px 10px -4px rgba(0, 0, 0, 0.7)'
  },
  light: {
    '--pn-surface': 'rgba(240, 240, 243, 0.8)',
    '--pn-solid': '#f0f0f3',
    '--pn-edge': 'rgba(24, 24, 27, 0.07)',
    '--pn-rim': 'rgba(255, 255, 255, 0.95)',
    '--pn-shadow': '0 22px 44px -22px rgba(24, 24, 27, 0.3), 0 6px 16px -10px rgba(24, 24, 27, 0.16)',
    '--pn-text': 'rgba(24, 24, 27, 0.6)',
    '--pn-strong': '#18181b',
    '--pn-pill': 'linear-gradient(180deg, #2c2c31 0%, #18181b 100%)',
    '--pn-pill-ink': '#ffffff',
    '--pn-pill-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 6px 14px -6px rgba(24, 24, 27, 0.45)',
    '--pn-dot': '#18181b',
    '--pn-ring': 'rgba(24, 24, 27, 0.45)',
    '--pn-tile': 'linear-gradient(180deg, #ffffff 0%, #f6f6f8 100%)',
    '--pn-tile-rim':
      'inset 0 0 0 1px rgba(24, 24, 27, 0.08), inset 0 1px 0 rgba(255, 255, 255, 1), 0 4px 10px -5px rgba(24, 24, 27, 0.25)'
  }
};

export const SIZES = {
  sm: { '--pn-h': '36px', '--pn-pad': '3px', '--pn-inner': '30px', '--pn-x': '12px', '--pn-font': '13px', '--pn-gap': '6px' },
  md: { '--pn-h': '44px', '--pn-pad': '4px', '--pn-inner': '36px', '--pn-x': '16px', '--pn-font': '14px', '--pn-gap': '8px' },
  lg: { '--pn-h': '52px', '--pn-pad': '5px', '--pn-inner': '42px', '--pn-x': '20px', '--pn-font': '15px', '--pn-gap': '10px' }
};

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const DOT_ENTRANCE_MS = 420;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const el = (tag, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
};

// Reads the links already in the nav, so the existing markup stays the source of truth.
function readItems(nav) {
  return Array.from(nav.querySelectorAll('a')).map(a => {
    const icon = a.querySelector('svg')?.outerHTML ?? '';
    const hasTimer = Boolean(a.querySelector('#navTimer, .nav-timer')) || a.hash === '#focus';
    const clone = a.cloneNode(true);
    clone.querySelectorAll('svg, #navTimer, .nav-timer').forEach(node => node.remove());
    return { label: clone.textContent.trim(), href: a.getAttribute('href') || '#', icon, hasTimer };
  });
}

// Icons are static SVG from our own markup; labels are set as text.
function buildFace(item, alt) {
  const face = el('span', alt ? 'pill-nav__face-alt' : 'pill-nav__face');
  if (alt) face.setAttribute('aria-hidden', 'true');
  face.insertAdjacentHTML('beforeend', item.icon);
  face.append(item.label);
  if (item.hasTimer) {
    const timer = el('span', 'nav-timer');
    if (!alt) timer.id = 'navTimer';
    face.append(timer);
  }
  return face;
}

/**
 * Mounts PillNav into an existing <nav> (or a selector for one).
 * Items come from the nav's links unless options.items is given.
 * @param {Element|string} container
 * @param {object} [options]
 * @param {Array<{label: string, href?: string, icon?: string, hasTimer?: boolean, ariaLabel?: string}>} [options.items]
 * @param {'dark'|'light'} [options.theme='dark']
 * @param {'sm'|'md'|'lg'} [options.size='md']
 * @param {'glass'|'solid'|'none'} [options.surface='glass']
 * @param {boolean} [options.shadow=true] Pass false when the nav scrolls sideways, since overflow clips the shadow.
 * @param {'pill'|'plain'} [options.itemStyle='pill']
 * @param {number} [options.activeIndex=-1]
 * @param {number} [options.bounce=0.3] How much the dot overshoots, 0..1
 * @param {boolean} [options.intro=true] Reveal the bar on mount
 * @param {string} [options.ariaLabel] Defaults to the nav's own aria-label
 * @param {Function} [options.onItemClick]
 * @returns {object|null} Controller with setActive, setActiveByHref, setTheme, refresh, destroy
 */
export function mountPillNav(container, options = {}) {
  const nav = typeof container === 'string' ? document.querySelector(container) : container;
  if (!nav) return null;

  const items = options.items?.length ? options.items : readItems(nav);
  const reduce = prefersReducedMotion();
  const intro = options.intro ?? true;
  const bounce = clamp(options.bounce ?? 0.3, 0, 1);
  const surface = options.surface ?? 'glass';
  const size = SIZES[options.size] ? options.size : 'md';
  const itemStyle = options.itemStyle === 'plain' ? 'plain' : 'pill';
  let theme = options.theme === 'light' ? 'light' : 'dark';
  let current = options.activeIndex ?? -1;

  const applyVars = () => {
    const palette = THEMES[theme];
    const vars = { ...palette, ...SIZES[size] };
    if (surface === 'glass') vars['--pn-blur'] = 'blur(20px) saturate(1.6)';
    if (surface === 'solid') {
      vars['--pn-surface'] = palette['--pn-solid'];
      vars['--pn-blur'] = 'none';
    }
    if (surface === 'none') {
      vars['--pn-surface'] = 'transparent';
      vars['--pn-shadow'] = 'none';
      vars['--pn-blur'] = 'none';
      vars['--pn-edge'] = 'transparent';
      vars['--pn-rim'] = 'transparent';
    }
    if (options.shadow === false) vars['--pn-shadow'] = 'none';
    for (const [key, value] of Object.entries(vars)) nav.style.setProperty(key, value);
  };

  nav.classList.add('pill-nav');
  nav.dataset.items = itemStyle;
  nav.setAttribute('aria-label', options.ariaLabel ?? nav.getAttribute('aria-label') ?? 'Main');

  const bar = el('div', 'pill-nav__bar pill-nav__surface');
  const track = el('div', 'pill-nav__track');
  const list = el('ul', 'pill-nav__list');
  const dot = el('span', 'pill-nav__dot');
  dot.setAttribute('aria-hidden', 'true');
  const slots = [];
  const links = [];

  items.forEach((item, index) => {
    const slot = el('li', 'pill-nav__slot');
    const link = el(item.href ? 'a' : 'button', 'pill-nav__item');
    if (item.href) link.setAttribute('href', item.href);
    else link.type = 'button';
    if (item.ariaLabel) link.setAttribute('aria-label', item.ariaLabel);
    const fill = el('span', 'pill-nav__fill');
    fill.setAttribute('aria-hidden', 'true');
    link.append(fill, buildFace(item, false), buildFace(item, true));
    link.addEventListener('click', event => {
      select(index, true);
      options.onItemClick?.(item, index, event);
    });
    link.addEventListener('focus', event => focusIn(index, event));
    link.addEventListener('blur', () => focusOut());
    slot.addEventListener('pointerenter', event => enter(index, event));
    slot.append(link);
    list.append(slot);
    slots.push(slot);
    links.push(link);
  });

  track.append(list, dot);
  bar.append(track, el('span', 'pill-nav__rim'));
  nav.replaceChildren(bar);
  applyVars();

  const state = { hover: -1, focus: false, dotX: 0, dotVelocity: 0, dotAlpha: 0, waiting: intro && !reduce };
  const rects = [];
  let raf = 0;
  let last = 0;
  let timer = 0;
  let disposed = false;

  const markCurrent = () => {
    links.forEach((link, index) => {
      if (index === current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  };

  const sync = () => {
    slots.forEach((slot, index) => {
      const hovered = state.hover === index;
      slot.toggleAttribute('data-lit', hovered);
      slot.toggleAttribute('data-hover', hovered);
    });
    nav.toggleAttribute('data-dot-lit', state.hover >= 0 && state.hover === current);
  };

  const measure = () => {
    slots.forEach((slot, index) => {
      rects[index] = { left: slot.offsetLeft, width: slot.offsetWidth };
      const reach = Math.ceil(2 * Math.sqrt((slot.offsetWidth / 2) ** 2 + slot.offsetHeight ** 2)) + 2;
      slot.style.setProperty('--pn-fill', `${reach}px`);
    });
  };

  const render = () => {
    const pull = clamp(Math.abs(state.dotVelocity) / 700, 0, 2.2);
    dot.style.transform = `translate3d(${state.dotX}px, 0, 0) scaleX(${1 + pull})`;
    dot.style.opacity = `${state.dotAlpha}`;
  };

  const tick = now => {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    const target = rects[current];
    let busy = false;

    if (target && !state.waiting) {
      const center = target.left + target.width / 2;
      if (state.dotAlpha < 0.02) {
        state.dotX = center;
        state.dotVelocity = 0;
      }
      if (reduce) {
        state.dotX = center;
        state.dotVelocity = 0;
      } else {
        const k = 360;
        const steps = Math.ceil(dt / (1 / 240));
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
          state.dotVelocity +=
            (-k * (state.dotX - center) - 2 * (1 - 0.5 * bounce) * Math.sqrt(k) * state.dotVelocity) * h;
          state.dotX += state.dotVelocity * h;
        }
      }
      state.dotAlpha += (1 - state.dotAlpha) * (reduce ? 1 : 1 - Math.exp(-dt / 0.1));
      busy = Math.abs(state.dotX - center) > 0.05 || Math.abs(state.dotVelocity) > 0.5 || state.dotAlpha < 0.999;
    } else {
      state.dotAlpha += (0 - state.dotAlpha) * (reduce ? 1 : 1 - Math.exp(-dt / 0.1));
      if (state.dotAlpha > 0.002) busy = true;
      else state.dotAlpha = 0;
    }

    render();
    if (busy) raf = requestAnimationFrame(tick);
  };

  const wake = () => {
    if (raf || disposed) return;
    last = 0;
    raf = requestAnimationFrame(tick);
  };

  const refresh = () => {
    measure();
    sync();
    render();
    wake();
  };

  const select = (index, animate = true) => {
    current = index;
    markCurrent();
    sync();
    const target = rects[index];
    if (target && !animate) {
      state.dotX = target.left + target.width / 2;
      state.dotVelocity = 0;
    }
    wake();
  };

  const enter = (index, event) => {
    if (event?.pointerType === 'touch') return;
    state.hover = index;
    state.focus = false;
    sync();
    wake();
  };

  const leave = () => {
    if (state.focus) return;
    state.hover = -1;
    sync();
    wake();
  };

  const focusIn = (index, event) => {
    const visible = event?.target?.matches?.(':focus-visible') ?? false;
    state.focus = visible;
    if (visible) state.hover = index;
    sync();
    wake();
  };

  const focusOut = () => {
    if (!state.focus) return;
    state.focus = false;
    state.hover = -1;
    sync();
    wake();
  };

  track.addEventListener('pointerleave', leave);

  if (intro && !reduce) {
    const width = bar.offsetWidth;
    const height = bar.offsetHeight;
    bar.animate(
      [
        { clipPath: `inset(0px ${Math.max(0, width - height)}px 0px 0px round ${height / 2}px)` },
        { clipPath: `inset(0px 0px 0px 0px round ${height / 2}px)` }
      ],
      { duration: 760, delay: 90, easing: EASE_OUT, fill: 'backwards' }
    );
    slots.forEach((slot, index) => {
      slot.animate(
        [
          { opacity: 0, transform: 'translateX(-10px)' },
          { opacity: 1, transform: 'translateX(0)' }
        ],
        { duration: 560, delay: 200 + index * 50, easing: EASE_OUT, fill: 'backwards' }
      );
    });
    timer = window.setTimeout(() => {
      state.waiting = false;
      wake();
    }, DOT_ENTRANCE_MS);
  }

  const resizeObserver = new ResizeObserver(refresh);
  resizeObserver.observe(track);
  document.fonts?.ready?.then(() => {
    if (!disposed) refresh();
  }).catch(() => {});

  markCurrent();
  refresh();

  return {
    element: nav,
    setActive(index, animate = true) {
      select(index, animate);
    },
    setActiveByHref(href, animate = true) {
      if (!href) return false;
      const clean = '#' + href.replace(/^#/, '');
      const index = items.findIndex(item => item.href === clean || item.href?.endsWith(clean));
      select(index, animate);
      return index >= 0;
    },
    setTheme(next) {
      theme = next === 'light' ? 'light' : 'dark';
      applyVars();
      refresh();
    },
    refresh,
    destroy() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      resizeObserver.disconnect();
      track.removeEventListener('pointerleave', leave);
    }
  };
}

export default mountPillNav;
