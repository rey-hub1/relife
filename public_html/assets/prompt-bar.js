// PromptBar - React Bits (Vanilla ES Module edition for LifeOS)
// Adapted from React Bits (https://reactbits.dev). Same behaviour as the React component
// (@ sources, / commands, model picker, effort slider with sparks, arrow-to-stop morph),
// minus attachments and dictation, which the Assistant backend does not accept.

const ARROW_UP = [12, 4.5, 18.5, 11, 14.25, 11, 14.25, 19.5, 9.75, 19.5, 9.75, 11, 5.5, 11];
const SQUARE = [12, 6, 18, 6, 18, 12, 18, 18, 6, 18, 6, 12, 6, 6];
const EDGE = 11;
const LINE = 22;

const ICON = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17l.7 1.8L21.5 19.5l-1.8.7L19 22l-.7-1.8-1.8-.7 1.8-.7z"/>',
  tick: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/>'
};
const svg = (name, size, extra = '') =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${ICON[name]}</svg>`;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mix = (a, b, t) => a + (b - a) * t;
const pathAt = (t) => {
  let d = '';
  for (let i = 0; i < ARROW_UP.length; i += 2) d += `${i ? 'L' : 'M'}${mix(ARROW_UP[i], SQUARE[i], t).toFixed(2)} ${mix(ARROW_UP[i + 1], SQUARE[i + 1], t).toFixed(2)}`;
  return `${d}Z`;
};
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2);
const parseToken = (draft) => {
  const m = /(^|\s)([@/])([\w-]*)$/.exec(draft);
  return m ? { kind: m[2] === '@' ? 'at' : 'slash', query: m[3].toLowerCase(), start: m.index + m[1].length } : null;
};

/**
 * @param {HTMLElement} host   container; its content is replaced
 * @param {object} options     placeholder, sources, commands, models, efforts, defaultEffort,
 *                             onSend(text, {model, effort}), onStop(), sparkBoost, maxRows,
 *                             morphDuration, squash, tilt
 */
export function createPromptBar(host, options = {}) {
  const o = {
    placeholder: 'Ask anything', sources: [], commands: [], models: [], efforts: ['Low', 'Medium', 'High', 'Extra', 'Max'],
    defaultEffort: '', sparkBoost: 1, maxRows: 5, morphDuration: 240, squash: 0.12, tilt: 8, ...options
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let draft = '';
  let busy = false;
  let model = o.models.find((m) => m.key === o.defaultModel) ?? o.models[0] ?? null;
  let effortIndex = o.efforts.includes(o.defaultEffort) ? o.efforts.indexOf(o.defaultEffort) : Math.max(0, Math.floor((o.efforts.length - 1) / 2));
  let plusOpen = false, modelOpen = false, effortOpen = false, dismissed = false, active = 0, pressed = false;

  host.innerHTML = `
    <div class="prompt-bar">
      <div class="prompt-bar__menu" hidden></div>
      <div class="prompt-bar__field" role="presentation">
        <canvas class="prompt-bar__sparks" aria-hidden="true"></canvas>
        <textarea class="prompt-bar__input" rows="1" aria-label="Message" enterkeyhint="send"></textarea>
        <div class="prompt-bar__bar">
          <button type="button" class="prompt-bar__tool" data-plus aria-label="Add sources" aria-expanded="false">${svg('plus', 16)}</button>
          <button type="button" class="prompt-bar__pick" data-model aria-label="Choose model" aria-expanded="false"><span></span>${svg('chevron', 12)}</button>
          <button type="button" class="prompt-bar__pick" data-effort aria-label="Choose effort" aria-expanded="false">${svg('sparkle', 13)}<span></span></button>
          <span class="prompt-bar__spacer"></span>
          <button type="button" class="prompt-bar__send" aria-label="Send" disabled>
            <svg class="prompt-bar__glyph" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="${pathAt(0)}"/></svg>
          </button>
        </div>
      </div>
    </div>`;
  const root = host.querySelector('.prompt-bar');
  const menu = root.querySelector('.prompt-bar__menu');
  const field = root.querySelector('.prompt-bar__field');
  const input = root.querySelector('.prompt-bar__input');
  const canvas = root.querySelector('.prompt-bar__sparks');
  const plusBtn = root.querySelector('[data-plus]');
  const modelBtn = root.querySelector('[data-model]');
  const effortBtn = root.querySelector('[data-effort]');
  const sendBtn = root.querySelector('.prompt-bar__send');
  const glyph = sendBtn.querySelector('svg');
  const glyphPath = glyph.querySelector('path');
  input.placeholder = o.placeholder;
  modelBtn.hidden = o.models.length === 0;
  effortBtn.hidden = o.efforts.length === 0;

  const token = () => (dismissed ? null : parseToken(draft));
  const openKind = () => (plusOpen ? 'at' : token()?.kind ?? (modelOpen ? 'model' : effortOpen ? 'effort' : null));
  const maxed = () => o.efforts.length > 1 && effortIndex === o.efforts.length - 1;
  const armed = () => busy || draft.trim().length > 0;
  const listFor = (kind) => {
    const q = plusOpen ? '' : token()?.query ?? '';
    if (kind === 'at') return o.sources.filter((s) => s.name.toLowerCase().includes(q));
    if (kind === 'slash') return o.commands.filter((c) => c.name.replace(/^\//, '').toLowerCase().startsWith(q));
    if (kind === 'model') return o.models;
    return [];
  };

  const focusInput = () => input.focus({ preventScroll: true });
  const closeMenus = () => { plusOpen = modelOpen = effortOpen = false; };

  // Effort slider geometry.
  const stepAt = (i) => `calc(${EDGE}px + (100% - ${EDGE * 2}px) * ${i / Math.max(1, o.efforts.length - 1)})`;
  const fillAt = (i) => (i === o.efforts.length - 1 ? '100%' : `calc(${stepAt(i)} + 7px)`);
  const setEffort = (i) => {
    const next = Math.max(0, Math.min(o.efforts.length - 1, i));
    if (next === effortIndex) return;
    effortIndex = next;
    o.onEffortChange?.(o.efforts[next]);
    render();
  };
  const effortFromPointer = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const k = (e.clientX - rect.left - EDGE) / Math.max(1, rect.width - 2 * EDGE);
    setEffort(Math.round(k * (o.efforts.length - 1)));
  };

  function renderMenu() {
    const kind = openKind();
    menu.hidden = !kind;
    if (!kind) { menu.innerHTML = ''; menu.dataset.kind = ''; return; }
    const rebuild = menu.dataset.kind !== kind || kind !== 'effort';
    menu.dataset.kind = kind;
    menu.setAttribute('role', kind === 'effort' ? 'dialog' : 'listbox');
    if (kind === 'effort') {
      const level = o.efforts[effortIndex] ?? '';
      if (rebuild || !menu.firstChild) {
        menu.innerHTML = `
          <div class="prompt-bar__effort-head"><span class="prompt-bar__effort-title">Effort</span><span class="prompt-bar__effort-level"></span>
            <span class="prompt-bar__effort-help" title="Higher effort thinks longer before answering">${svg('help', 14)}</span></div>
          <div class="prompt-bar__effort-ends"><span>Faster</span><span>Smarter</span></div>
          <div class="prompt-bar__effort-track" role="slider" tabindex="0" aria-label="Effort" aria-valuemin="0" aria-valuemax="${o.efforts.length - 1}">
            <span class="prompt-bar__effort-fill"></span>${o.efforts.map((_, i) => `<i class="prompt-bar__effort-dot" style="left:${stepAt(i)}"></i>`).join('')}<span class="prompt-bar__effort-thumb"></span></div>`;
        const track = menu.querySelector('.prompt-bar__effort-track');
        track.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          try { track.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
          track.focus({ preventScroll: true });
          effortFromPointer(e);
        });
        track.addEventListener('pointermove', (e) => { if (e.buttons & 1) effortFromPointer(e); });
        track.addEventListener('keydown', (e) => {
          const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
          if (step) { e.preventDefault(); setEffort(effortIndex + step); }
          else if (e.key === 'Home') { e.preventDefault(); setEffort(0); }
          else if (e.key === 'End') { e.preventDefault(); setEffort(o.efforts.length - 1); }
          else if (e.key === 'Escape') { effortOpen = false; render(); focusInput(); }
        });
      }
      const track = menu.querySelector('.prompt-bar__effort-track');
      menu.querySelector('.prompt-bar__effort-level').textContent = level;
      track.setAttribute('aria-valuenow', String(effortIndex));
      track.setAttribute('aria-valuetext', level);
      track.style.setProperty('--pb-effort-x', stepAt(effortIndex));
      track.style.setProperty('--pb-effort-fill', fillAt(effortIndex));
      return;
    }
    const list = listFor(kind);
    const cursor = Math.min(active, Math.max(0, list.length - 1));
    const q = plusOpen ? '' : token()?.query ?? '';
    menu.setAttribute('aria-label', kind === 'at' ? 'Sources' : kind === 'slash' ? 'Commands' : 'Models');
    menu.innerHTML = `<span class="prompt-bar__glow" aria-hidden="true"></span>${list.map((row, i) => `
      <button type="button" role="option" class="prompt-bar__row" data-i="${i}" aria-selected="${i === cursor}">
        ${kind === 'at' ? `<span class="prompt-bar__row-icon">${row.icon ?? ''}</span>` : ''}
        <span class="prompt-bar__row-name">${esc(row.name)}</span>
        ${row.description ? `<span class="prompt-bar__row-desc">${esc(row.description)}</span>` : ''}
        ${kind === 'model' ? `<span class="prompt-bar__row-tag">${esc(row.tag ?? '')}</span><span class="prompt-bar__row-check"${row.key === model?.key ? ' data-on' : ''}>${svg('tick', 13)}</span>` : ''}
      </button>`).join('')}${list.length ? '' : `<div class="prompt-bar__empty">No matches for “${esc(q)}”</div>`}`;
    const glow = menu.querySelector('.prompt-bar__glow');
    const row = menu.querySelectorAll('.prompt-bar__row')[cursor];
    if (row) { glow.style.transform = `translateY(${row.offsetTop}px)`; glow.style.height = `${row.offsetHeight}px`; glow.style.opacity = '1'; }
  }

  function render() {
    root.style.setProperty('--pb-press', String(o.pressScale ?? 0.96));
    root.toggleAttribute('data-max', maxed());
    field.toggleAttribute('data-max', maxed());
    root.toggleAttribute('data-busy', busy);
    root.classList.toggle('is-disabled', false);
    plusBtn.setAttribute('aria-expanded', String(plusOpen)); plusBtn.toggleAttribute('data-on', plusOpen);
    modelBtn.setAttribute('aria-expanded', String(modelOpen)); modelBtn.toggleAttribute('data-on', modelOpen);
    effortBtn.setAttribute('aria-expanded', String(effortOpen)); effortBtn.toggleAttribute('data-on', effortOpen);
    effortBtn.toggleAttribute('data-max', maxed());
    if (model) modelBtn.querySelector('span').textContent = model.name;
    effortBtn.querySelector('span').textContent = o.efforts[effortIndex] ?? '';
    sendBtn.disabled = !armed();
    sendBtn.toggleAttribute('data-armed', armed());
    sendBtn.toggleAttribute('data-pressed', pressed && armed());
    sendBtn.setAttribute('aria-label', busy ? 'Stop' : 'Send');
    renderMenu();
    updateSparks();
  }

  function autosize() {
    input.style.height = '0px';
    const max = LINE * o.maxRows;
    input.style.height = `${Math.min(input.scrollHeight, max)}px`;
    input.style.overflowY = input.scrollHeight > max ? 'auto' : 'hidden';
  }

  // Arrow <-> stop-square morph.
  let t = 0, morph = null;
  const paintGlyph = (v) => {
    glyphPath.setAttribute('d', pathAt(v));
    const goo = reduce ? 0 : Math.sin(v * Math.PI);
    const sx = 1 - o.squash * goo;
    glyph.style.transform = goo ? `rotate(${(busy ? 1 : -1) * o.tilt * goo}deg) scale(${sx}, ${1 / sx})` : '';
  };
  function morphTo(target) {
    if (morph) cancelAnimationFrame(morph);
    const from = t;
    if (from === target) return;
    if (reduce) { t = target; paintGlyph(t); return; }
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / o.morphDuration);
      t = mix(from, target, easeInOut(k));
      paintGlyph(t);
      morph = k < 1 ? requestAnimationFrame(step) : null;
    };
    morph = requestAnimationFrame(step);
  }

  // Sparks at the top effort.
  const typing = { energy: 0, strokes: 0 };
  let sparkStop = null;
  function updateSparks() {
    const want = maxed() && !reduce;
    if (want && !sparkStop) sparkStop = startSparks();
    else if (!want && sparkStop) { sparkStop(); sparkStop = null; }
  }
  function startSparks() {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const color = getComputedStyle(root).getPropertyValue('--pb-spark').trim() || '#d97757';
    typing.strokes = 0;
    let raf = 0, last = performance.now(), w = 0, h = 0, due = 0, speed = 1, pulse = 0;
    const parts = [];
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = rect.width; h = rect.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const spawn = (burst) => parts.push({
      x: Math.random() * w, y: burst ? h * (0.2 + Math.random() * 0.8) : h + 3, r: 0.9 + Math.random() * 1.1,
      vy: -(7 + Math.random() * 9), sway: (Math.random() - 0.5) * 10, phase: Math.random() * Math.PI * 2,
      life: burst ? Math.random() * 1.2 : 0, span: 2.4 + Math.random() * 2.4
    });
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      typing.energy *= Math.exp(-dt / 0.8);
      pulse *= Math.exp(-dt / 0.16);
      if (typing.strokes > 0) { typing.strokes = 0; if (o.sparkBoost > 0) pulse = 1; }
      const energy = typing.energy * o.sparkBoost;
      speed += (1 + energy * 6 - speed) * (1 - Math.exp(-dt / 0.15));
      due += dt;
      while (due > 0.14) { due -= 0.14; if (parts.length < 30) spawn(false); }
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 6 + energy * 10 + pulse * 6;
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        const p = parts[i];
        p.life += dt;
        if (p.life > p.span) { parts.splice(i, 1); continue; }
        const k = p.life / p.span;
        const twinkle = 0.7 + 0.3 * Math.sin((now / 160) * (1 + energy) + p.phase);
        p.y += p.vy * dt * speed;
        if (p.y < -4) { p.y = h + 3; p.x = Math.random() * w; }
        const edge = Math.min(1, Math.max(0, p.y / 14), Math.max(0, (h - p.y) / 14));
        ctx.globalAlpha = Math.min(1, Math.sin(k * Math.PI) * (0.9 + energy * 0.25) * twinkle) * edge;
        ctx.beginPath();
        ctx.arc(p.x + Math.sin((now / 900) * (1 + energy * 0.8) + p.phase) * p.sway, p.y, p.r * twinkle * (1 + energy * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    resize();
    for (let i = 0; i < 26; i += 1) spawn(true);
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); ctx.clearRect(0, 0, w, h); };
  }

  function pick(row) {
    if (openKind() === 'model') { model = row; modelOpen = false; render(); focusInput(); return; }
    const tk = token();
    const head = tk ? draft.slice(0, tk.start) : draft;
    draft = openKind() === 'at' ? `${head}@${row.name} ` : `${head}${row.name} `;
    input.value = draft;
    plusOpen = false; dismissed = false; active = 0;
    autosize(); render(); focusInput();
  }

  function send() {
    const text = draft.trim();
    if (!text || busy) return;
    o.onSend?.(text, { model, effort: o.efforts[effortIndex] ?? '' });
    draft = ''; input.value = ''; dismissed = false; closeMenus();
    autosize(); render(); focusInput();
  }

  input.addEventListener('input', () => {
    draft = input.value;
    typing.energy = Math.min(1.6, typing.energy + 0.22);
    typing.strokes = Math.min(4, typing.strokes + 1);
    dismissed = false; closeMenus(); active = 0;
    autosize(); render();
  });
  input.addEventListener('focus', () => { if (plusOpen || modelOpen || effortOpen) { closeMenus(); render(); } });
  input.addEventListener('keydown', (e) => {
    const kind = openKind();
    const list = kind && kind !== 'effort' ? listFor(kind) : [];
    if (kind && list.length) {
      const cursor = Math.min(active, list.length - 1);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (cursor + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length;
        render();
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(list[cursor]); return; }
    }
    if (e.key === 'Escape') {
      if (kind) { e.preventDefault(); dismissed = true; closeMenus(); render(); }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });

  menu.addEventListener('mousedown', (e) => e.preventDefault());
  menu.addEventListener('pointerover', (e) => {
    const row = e.target.closest?.('.prompt-bar__row');
    if (row && Number(row.dataset.i) !== active) { active = Number(row.dataset.i); renderMenu(); }
  });
  menu.addEventListener('click', (e) => {
    const row = e.target.closest('.prompt-bar__row');
    if (!row) return;
    const list = listFor(openKind());
    if (list[Number(row.dataset.i)]) pick(list[Number(row.dataset.i)]);
  });

  field.addEventListener('pointerdown', (e) => { if (e.target === field || e.target === input) { closeMenus(); render(); } });
  field.addEventListener('click', focusInput);
  for (const [button, toggle] of [
    [plusBtn, () => { modelOpen = effortOpen = false; active = 0; plusOpen = !plusOpen; }],
    [modelBtn, () => { plusOpen = effortOpen = false; active = Math.max(0, o.models.indexOf(model)); modelOpen = !modelOpen; }],
    [effortBtn, () => { plusOpen = modelOpen = false; effortOpen = !effortOpen; }]
  ]) {
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => { toggle(); render(); focusInput(); });
  }
  sendBtn.addEventListener('mousedown', (e) => e.preventDefault());
  sendBtn.addEventListener('pointerdown', (e) => { if (e.button === 0 && armed()) { pressed = true; render(); } });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) sendBtn.addEventListener(name, () => { if (pressed) { pressed = false; render(); } });
  sendBtn.addEventListener('click', () => { if (busy) o.onStop?.(); else send(); });

  const onOutside = (e) => { if ((plusOpen || modelOpen || effortOpen) && !root.contains(e.target)) { closeMenus(); render(); } };
  document.addEventListener('pointerdown', onOutside);

  autosize();
  render();

  return {
    focus: focusInput,
    setBusy(value) { busy = Boolean(value); morphTo(busy ? 1 : 0); render(); },
    setDraft(text) { draft = String(text ?? ''); input.value = draft; autosize(); render(); },
    destroy() { document.removeEventListener('pointerdown', onOutside); sparkStop?.(); if (morph) cancelAnimationFrame(morph); host.textContent = ''; }
  };
}
