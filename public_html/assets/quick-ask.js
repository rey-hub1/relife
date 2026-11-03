// Sends a command-bar message to the Assistant's Main conversation without leaving the
// current tab. Progress and the answer appear in a toast; its button opens the
// Assistant. Messages run one at a time so two quick lines cannot interleave in the
// same thread.
import { showToast } from './toast.js?v=toast-1';

let mainId = null;
let chain = Promise.resolve();

async function csrf() {
  try {
    const stored = appStorage.getItem('edi_csrf');
    if (stored) return stored;
  } catch { /* fall through to the endpoint */ }
  const response = await fetch('/state.php', { headers: { Accept: 'application/json' }, cache: 'no-store', redirect: 'error' });
  const payload = response.ok ? await response.json().catch(() => null) : null;
  return payload?.csrf || '';
}

async function api(method, body) {
  const options = { method, cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' } };
  let url = '/assistant.php?view=main';
  if (body) {
    url = '/assistant.php';
    options.headers['Content-Type'] = 'application/json';
    options.headers['X-CSRF-Token'] = await csrf();
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message || payload?.error || `Request failed (${response.status})`);
  return payload?.data ?? payload;
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const SOURCE_LABELS = { jev: 'Jev', shortcut: 'Instant', llm: 'LLM', 'jev+llm': 'Jev → LLM' };

async function run(message, toast, hooks) {
  const { openAssistant, refreshAssistant } = hooks;
  try {
    if (mainId === null) mainId = (await api('GET')).thread.id;
    const data = await api('POST', { action: 'send', thread: mainId, message });
    refreshAssistant();
    hooks.runActions?.(data.actions);
    if (data.status === 'pending') {
      const tools = (data.pending || []).map((item) => item.tool).join(', ');
      toast.update({ tone: 'default', title: 'Needs your approval', description: tools || message, actionLabel: 'Review', onAction: openAssistant, duration: 0 });
      return;
    }
    // Say who answered: Jev, a built-in rule, the language model, or the model routed by Jev.
    const last = [...(data.messages || [])].reverse().find((entry) => entry.role === 'assistant');
    const by = SOURCE_LABELS[last?.source];
    toast.update({
      tone: 'default',
      title: clip((data.reply || 'Done.').replace(/\s+/g, ' ').trim(), 140),
      description: by ? `${by} · ${clip(message, 80)}` : message,
      actionLabel: 'Open Assistant',
      onAction: openAssistant,
      duration: 8000,
    });
  } catch (error) {
    toast.update({ tone: 'error', title: 'Could not send', description: clip(error.message || String(error), 120), actionLabel: 'Open Assistant', onAction: openAssistant, duration: 9000 });
  }
}

export function quickAsk(message, hooks) {
  const toast = showToast({ tone: 'working', title: 'Sending to Assistant…', description: clip(message, 80), duration: 0, closeButton: false });
  chain = chain.then(() => run(message, toast, hooks));
  return chain;
}
