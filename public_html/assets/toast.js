// Swipe toast, bottom-right. Ported from React Bits' SwipeToast to plain DOM: it rises
// in, a fuse burns along one edge until it closes itself, hovering or focusing pauses
// the fuse, and a downward drag or flick dismisses it. `update()` swaps the content in
// place and re-arms the fuse, so one toast can go from "working" to "done".
const FLICK = 0.11;        // px/ms: a faster release always dismisses
const DEAD_ZONE = 3;       // px before a press counts as a drag
const RESIST_PX = 24;      // how far a drag upwards can stretch
const SWIPE_DISTANCE = 40; // px a slow drag must travel before release dismisses
const COLLAPSE_MS = 200;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const BURN = [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }];

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const rubberband = (over, dim, c = 0.55) => (over * dim * c) / (dim + c * Math.abs(over));

function region() {
  let node = document.querySelector('.swipe-toast-region');
  if (!node) {
    node = document.createElement('div');
    node.className = 'swipe-toast-region';
    document.body.append(node);
  }
  return node;
}

/**
 * @param {{title?:string, description?:string, actionLabel?:string, onAction?:()=>void,
 *          duration?:number, fuse?:'bottom'|'top'|'none', tone?:'default'|'working'|'error',
 *          closeButton?:boolean, onClose?:(reason:string)=>void}} options
 */
export function showToast(options = {}) {
  let opts = { duration: 4000, fuse: 'bottom', tone: 'default', closeButton: true, ...options };
  const root = document.createElement('div');
  root.className = 'swipe-toast';
  root.innerHTML = `
    <div class="swipe-toast__gate"><div class="swipe-toast__lift">
      <div class="swipe-toast__card" role="status" aria-live="polite" aria-atomic="true" tabindex="0">
        <span class="swipe-toast__spinner" aria-hidden="true"></span>
        <span class="swipe-toast__body"><span class="swipe-toast__title"></span><span class="swipe-toast__desc"></span></span>
        <button type="button" class="swipe-toast__action"></button>
        <button type="button" class="swipe-toast__close" aria-label="Close"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        <i class="swipe-toast__fuse" aria-hidden="true"></i>
      </div>
    </div></div>`;
  region().append(root);

  const card = root.querySelector('.swipe-toast__card');
  const titleEl = root.querySelector('.swipe-toast__title');
  const descEl = root.querySelector('.swipe-toast__desc');
  const actionEl = root.querySelector('.swipe-toast__action');
  const closeEl = root.querySelector('.swipe-toast__close');
  const fuseEl = root.querySelector('.swipe-toast__fuse');

  const flags = { hover: false, interacting: false, focus: false, hidden: false };
  let phase = 'open';
  let burn = null;
  let drag = null;
  let dragY = 0;
  let closeTimer = 0;
  let leaving = false;

  const syncFuse = () => {
    if (!burn) return;
    if (flags.hover || flags.interacting || flags.focus || flags.hidden) burn.pause();
    else if (burn.playState === 'paused') burn.play();
  };

  function finish(reason) {
    phase = 'gone';
    root.dataset.phase = 'gone';
    document.removeEventListener('visibilitychange', onVisibility);
    clearTimeout(closeTimer);
    // Let the row collapse so the toasts above it settle smoothly, then drop the node.
    closeTimer = setTimeout(() => { root.remove(); opts.onClose?.(reason); }, COLLAPSE_MS);
  }

  function close(reason) {
    if (phase !== 'open' || leaving) return;
    if (drag) return;
    burn?.pause();
    const instant = reason === 'escape' || reduced();
    phase = 'closing';
    root.dataset.phase = 'closing';
    if (instant) root.dataset.instant = '';
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => finish(reason), instant ? 0 : 280);
  }

  function arm() {
    burn?.cancel();
    burn = null;
    const timed = opts.duration > 0;
    root.dataset.fuse = timed ? opts.fuse : 'none';
    if (!timed) return;
    burn = fuseEl.animate(BURN, { duration: opts.duration, easing: 'linear', fill: 'forwards' });
    burn.onfinish = () => close('timeout');
    syncFuse();
  }

  function render() {
    root.dataset.tone = opts.tone;
    titleEl.textContent = opts.title || '';
    descEl.textContent = opts.description || '';
    descEl.hidden = !opts.description;
    actionEl.textContent = opts.actionLabel || '';
    actionEl.hidden = !opts.actionLabel;
    closeEl.hidden = !opts.closeButton;
    arm();
  }

  actionEl.addEventListener('click', () => { opts.onAction?.(); close('action'); });
  closeEl.addEventListener('click', () => close('close'));
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); close('escape'); }
  });
  card.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') { flags.hover = true; syncFuse(); } });
  card.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') { flags.hover = false; syncFuse(); } });
  card.addEventListener('focusin', () => { flags.focus = true; syncFuse(); });
  card.addEventListener('focusout', (event) => {
    if (!card.contains(event.relatedTarget)) { flags.focus = false; syncFuse(); }
  });
  const onVisibility = () => { flags.hidden = document.hidden; syncFuse(); };
  document.addEventListener('visibilitychange', onVisibility);

  const setY = (value) => { dragY = value; card.style.transform = value ? `translateY(${value}px)` : ''; };

  card.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag || leaving || event.target.closest('button')) return;
    try { card.setPointerCapture(event.pointerId); } catch { /* the pointer may already be gone */ }
    card.getAnimations().forEach((animation) => animation.cancel());
    drag = { id: event.pointerId, startY: event.clientY, grab: null, moved: false, hist: [[performance.now(), dragY]] };
    flags.interacting = true;
    syncFuse();
  });
  card.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.grab === null) {
      if (Math.abs(event.clientY - drag.startY) < DEAD_ZONE) return;
      drag.grab = event.clientY - dragY;
      card.dataset.swiping = '';
    }
    const raw = event.clientY - drag.grab;
    const next = raw >= 0 ? raw : rubberband(raw, RESIST_PX);
    setY(next);
    drag.moved = true;
    drag.hist.push([performance.now(), next]);
    if (drag.hist.length > 4) drag.hist.shift();
  });
  const release = (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const { hist, moved } = drag;
    drag = null;
    delete card.dataset.swiping;
    try { card.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    flags.interacting = false;
    const [t0, y0] = hist[0];
    const [t1, y1] = hist[hist.length - 1];
    const velocity = hist.length < 2 || performance.now() - t1 > 100 ? 0 : (y1 - y0) / Math.max(1, t1 - t0);
    const dy = dragY;
    if (dy > 0 && (velocity > FLICK || (dy >= SWIPE_DISTANCE && velocity >= 0))) {
      leaving = true;
      burn?.pause();
      const out = card.animate(
        [{ transform: `translateY(${dy}px)`, opacity: 1 }, { transform: `translateY(${dy + card.offsetHeight}px)`, opacity: 0 }],
        { duration: reduced() ? 120 : 260, easing: EASE_OUT, fill: 'forwards' }
      );
      out.onfinish = () => { leaving = false; finish('swipe'); };
      return;
    }
    if (moved) {
      const back = card.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
        { duration: reduced() ? 200 : 450, easing: reduced() ? EASE_OUT : 'cubic-bezier(0.34, 1.4, 0.64, 1)' }
      );
      back.onfinish = () => setY(0);
      card.style.transform = '';
      dragY = 0;
    }
    syncFuse();
  };
  card.addEventListener('pointerup', release);
  card.addEventListener('pointercancel', release);

  render();
  return {
    update(next) { if (phase !== 'open') return; opts = { ...opts, ...next }; render(); },
    close: (reason = 'programmatic') => close(reason),
    get open() { return phase === 'open'; },
  };
}
