// Styled dialogs that replace window.alert, confirm and prompt across LifeOS.
// Every call returns a Promise: alert resolves when closed, confirm resolves to
// true/false, prompt resolves to the typed text or null when cancelled.
// Uses the native <dialog> element for focus trapping, Escape and modal semantics.
(() => {
  const STYLE_ID = 'app-dialog-style';
  const STYLES = `
@keyframes app-dialog-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
.app-dialog {
  box-sizing: border-box;
  width: min(380px, calc(100vw - 32px));
  max-width: none;
  margin: auto;
  padding: 0;
  border: 1px solid var(--color-rule-2);
  border-radius: var(--radius-card);
  background: var(--color-paper-2);
  color: var(--color-ink);
  font-family: var(--font-body);
  box-shadow: none;
}
.app-dialog[open] { animation: app-dialog-in var(--dur-short) var(--ease-out); }
.app-dialog::backdrop { background: var(--backdrop-dim); }
.app-dialog-form { display: grid; gap: var(--space-sm); margin: 0; padding: var(--space-lg); }
.app-dialog-title {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-body);
  font-size: var(--text-lg);
  font-weight: var(--display-weight);
  letter-spacing: var(--tracking-display);
  line-height: 1.3;
}
.app-dialog-message {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-sm);
  line-height: 1.55;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.app-dialog-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 36px;
  padding: var(--space-2xs) var(--space-sm);
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-pill);
  background: var(--color-paper-3);
  color: var(--color-ink);
  font: inherit;
  font-size: var(--text-sm);
}
.app-dialog-input:focus-visible,
.app-dialog-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
.app-dialog-actions { display: flex; justify-content: flex-end; gap: var(--space-xs); margin-top: var(--space-xs); }
.app-dialog-btn {
  min-height: 34px;
  padding: 0 var(--space-md);
  border: 1px solid var(--color-rule-2);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--color-ink);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 160ms var(--ease-out), border-color 160ms var(--ease-out);
}
.app-dialog-btn:hover { background: var(--color-paper-3); }
.app-dialog-btn.primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-ink);
}
.app-dialog-btn.primary:hover { background: var(--color-accent-hover, var(--color-accent)); }
.app-dialog[data-tone="danger"] .app-dialog-btn.primary {
  border-color: var(--color-bad);
  background: var(--color-bad);
  color: var(--color-accent-ink);
}
@media (prefers-reduced-motion: reduce) {
  .app-dialog[open] { animation: none; }
}
`;

  let dialogCount = 0;
  // One dialog on screen at a time; later calls wait for the current one to close.
  let queue = Promise.resolve();

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const ensureStyles = () => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLES;
    document.head.append(style);
  };

  const show = (kind, options) => new Promise(resolve => {
    ensureStyles();
    const {title, message = '', confirmLabel = 'OK', cancelLabel = 'Cancel', tone = 'default', defaultValue = '', placeholder = ''} = options;
    const returnFocus = document.activeElement;
    const dialog = element('dialog', 'app-dialog');
    dialog.dataset.tone = tone;
    const titleId = `app-dialog-title-${++dialogCount}`;
    if (title) dialog.setAttribute('aria-labelledby', titleId);
    else dialog.setAttribute('aria-label', message || 'Dialog');

    const form = element('form', 'app-dialog-form');
    if (title) {
      const heading = element('h2', 'app-dialog-title', title);
      heading.id = titleId;
      form.append(heading);
    }
    if (message) form.append(element('p', 'app-dialog-message', message));

    let input = null;
    if (kind === 'prompt') {
      input = element('input', 'app-dialog-input');
      input.type = 'text';
      input.value = defaultValue;
      input.placeholder = placeholder;
      input.autocomplete = 'off';
      input.setAttribute('aria-label', title || message || 'Value');
      form.append(input);
    }

    const actions = element('div', 'app-dialog-actions');
    let cancelButton = null;
    if (kind !== 'alert') {
      cancelButton = element('button', 'app-dialog-btn', cancelLabel);
      cancelButton.type = 'button';
      actions.append(cancelButton);
    }
    const okButton = element('button', 'app-dialog-btn primary', confirmLabel);
    okButton.type = 'submit';
    actions.append(okButton);
    form.append(actions);
    dialog.append(form);

    // Every way out goes through finish(): the dialog is removed and the promise settles in one step,
    // instead of waiting for the browser's asynchronous close event.
    const cancelValue = kind === 'confirm' ? false : kind === 'prompt' ? null : undefined;
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({preventScroll: true});
      resolve(value);
    };
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (kind === 'confirm') finish(true);
      else if (kind === 'prompt') finish(input.value);
      else finish(undefined);
    });
    cancelButton?.addEventListener('click', () => finish(cancelValue));
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish(cancelValue);
    });
    // Track where the press started, so a text selection dragged out of the box does not close it.
    let pressedBackdrop = false;
    dialog.addEventListener('mousedown', event => { pressedBackdrop = event.target === dialog; });
    dialog.addEventListener('click', event => {
      if (pressedBackdrop && event.target === dialog) finish(cancelValue);
    });

    document.body.append(dialog);
    dialog.showModal();
    if (input) { input.focus(); input.select(); }
    else (tone === 'danger' && cancelButton ? cancelButton : okButton).focus();
  });

  const enqueue = (kind, options) => {
    const normalized = typeof options === 'string' ? {message: options} : {...(options || {})};
    const run = queue.then(() => show(kind, normalized));
    queue = run.catch(() => {});
    return run;
  };

  globalThis.appDialog = Object.freeze({
    alert: options => enqueue('alert', options),
    confirm: options => enqueue('confirm', options),
    prompt: options => enqueue('prompt', options),
  });

  // Override window.alert so unstyled browser alerts are replaced across the app
  if (typeof window !== 'undefined') {
    window.alert = message => {
      enqueue('alert', typeof message === 'string' ? { message } : message);
    };
  }
})();
