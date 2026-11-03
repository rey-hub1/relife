// Command bar: one input, available from every tab. Whatever is typed goes to the
// Assistant's Main conversation, so "20 beli kopken jago" logs spending the same way a
// chat message would. Cmd/Ctrl+K opens it, Ctrl+Space too; Cmd+Space belongs to macOS
// Spotlight and never reaches a web page.
const EXAMPLES = ['20 beli kopken jago', 'catat: ide landing page baru', 'goal baca 12 buku tahun ini', 'berapa saldo semua wallet?'];

export function isSpotlightKey(event) {
  if (event.defaultPrevented || event.altKey || event.shiftKey) return false;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') return true;
  return event.ctrlKey && !event.metaKey && (event.code === 'Space' || event.key === ' ');
}

export function mountSpotlight({ onSubmit }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'spotlight';
  dialog.setAttribute('aria-label', 'Ask the Assistant');
  dialog.innerHTML = `
    <form method="dialog" class="spotlight-form" autocomplete="off">
      <svg class="spotlight-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input class="spotlight-input" type="text" maxlength="2000" spellcheck="false" aria-label="Message for the Assistant" enterkeyhint="send">
    </form>
    <p class="spotlight-foot"><span><kbd>↵</kbd> send to Assistant</span><span><kbd>esc</kbd> close</span></p>`;
  document.body.append(dialog);

  const input = dialog.querySelector('.spotlight-input');
  let turn = 0;

  function open() {
    if (dialog.open) { input.select(); return; }
    input.value = '';
    input.placeholder = `Ask or log — ${EXAMPLES[turn++ % EXAMPLES.length]}`;
    dialog.showModal();
    input.focus();
  }

  dialog.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (message === '') return;
    dialog.close();
    onSubmit(message);
  });
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener('mousedown', (event) => { if (event.target === dialog) dialog.close(); });

  return { open, close: () => dialog.close() };
}
