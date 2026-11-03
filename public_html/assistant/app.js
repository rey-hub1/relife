// LifeOS Assistant chat. Talks to /assistant.php; renders the transcript, the tool
// calls the model made, and any approval prompts. Text is inserted with textContent or through the shared
// escapeHtml helper — never straight into innerHTML.
const $ = (id) => document.getElementById(id);
const log = $('chatLog');
const connection = $('connection');
const status = $('chatStatus');
import { createPromptBar } from '../assets/prompt-bar.js?v=pb-2';

const composer = $('composer');
const loaderHost = $('chatLoader');
let promptBar = null;
let controller = null;
const page = document.querySelector('main.assistant');
const threadsPanel = $('threads');
const esc = (value) => globalThis.lifeOsHtml.escapeHtml(String(value ?? ''));

let threadId = null;
let mainId = null;
let pending = [];
let busy = false;
let csrf = '';
let modelName = '';

const ROLE_LABEL = { user: 'you', assistant: 'assistant', tool: 'tool' };

async function api(method, url, body, signal) {
  const options = { signal, method, cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.headers['X-CSRF-Token'] = csrf;
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message || payload?.error || `Request failed (${response.status})`);
  return payload?.data ?? payload;
}

function csrfFrom() {
  return new Promise((resolve) => {
    if (globalThis.appStorage?.getItem) {
      try {
        const raw = appStorage.getItem('edi_csrf');
        if (raw) return resolve(raw);
      } catch { /* fall through to the endpoint */ }
    }
    fetch('/state.php', { headers: { Accept: 'application/json' }, cache: 'no-store', redirect: 'error' })
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => resolve(payload?.csrf || ''))
      .catch(() => resolve(''));
  });
}

function setStatus(text) { status.textContent = text || ''; }

// ok = ready, warn = needs setup, bad = unreachable.
function setConnection(kind, text) {
  connection.dataset.state = kind;
  connection.textContent = text;
}

function relativeTime(ms) {
  const then = Number(ms);
  if (!Number.isFinite(then) || then <= 0) return '';
  const minutes = Math.floor((Date.now() - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(then).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

// Who wrote a reply: Jev (Typesafe AI), a plain rule, the language model, or the model routed by Jev.
const SOURCES = {
  jev: { label: 'Jev', hint: 'Written by Jev (Typesafe AI) straight to the ledger. No LLM was used.' },
  shortcut: { label: 'Instant', hint: 'Answered by a built-in rule. No AI was used.' },
  llm: { label: 'LLM', hint: 'Written by the language model.' },
  'jev+llm': { label: 'Jev, then LLM', hint: 'Jev read the message and routed it; the language model wrote the reply.' }
};

function clockTime(ms) {
  if (!Number.isFinite(Number(ms)) || Number(ms) <= 0) return null;
  const time = document.createElement('time');
  time.className = 'msg-time';
  time.dateTime = new Date(Number(ms)).toISOString();
  time.textContent = new Date(Number(ms)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return time;
}

function sourceBadge(source) {
  const info = SOURCES[source];
  if (!info) return null;
  const badge = document.createElement('span');
  badge.className = 'source';
  badge.dataset.source = source;
  badge.textContent = info.label;
  badge.title = source.includes('llm') && modelName ? `${info.hint} Model: ${modelName}` : info.hint;
  return badge;
}

function copyButton(text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'msg-copy';
  button.textContent = 'Copy';
  button.setAttribute('aria-label', 'Copy reply');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Failed';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1500);
  });
  return button;
}

function setBusy(value) {
  busy = value;
  promptBar?.setBusy(value);
  if (!value) promptBar?.focus();
}

// A plain 'Thinking' row while a turn is in flight; the status line carries any outcome.
function showLoader(on) {
  loaderHost.hidden = !on;
}

function inlineMarkdown(text) {
  return esc(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noreferrer noopener">$1</a>');
}

// Tool results are folded into one line; the raw output opens on demand.
function renderMessage(entry) {
  const template = $('messageTemplate').content.cloneNode(true);
  const article = template.querySelector('.msg');
  const role = article.querySelector('.msg-role');
  const body = article.querySelector('.msg-body');
  article.classList.add(entry.role);
  if (entry.role === 'tool') {
    const content = entry.content || '';
    const failed = /^(\w+_error|.*: )?(validation_error|not_found|unauthorized)/.test(content) || /^ERR|error:/i.test(content);
    if (failed) article.classList.add('failed');
    const details = document.createElement('details');
    details.className = 'tool-call';
    const summary = document.createElement('summary');
    summary.textContent = `${entry.toolName || 'tool'} · ${failed ? 'failed' : 'done'}`;
    const output = document.createElement('pre');
    output.textContent = content;
    details.append(summary, output);
    body.replaceWith(details);
    role.remove();
    return article;
  }
  // Speakers are told apart by layout, so the label is kept for screen readers only.
  role.textContent = ROLE_LABEL[entry.role] || entry.role;
  role.classList.add('sr-only');
  body.innerHTML = inlineMarkdown(entry.content || '');
  if (entry.role === 'assistant' && entry.content) {
    const foot = document.createElement('div');
    foot.className = 'msg-foot';
    const badge = sourceBadge(entry.source);
    if (badge) foot.append(badge);
    const when = clockTime(entry.createdAt);
    if (when) foot.append(when);
    foot.append(copyButton(entry.content));
    article.append(foot);
  }
  return article;
}

function renderPending() {
  log.querySelectorAll('.pending').forEach((node) => node.remove());
  if (!pending.length) return;
  for (const item of pending) {
    const template = $('pendingTemplate').content.cloneNode(true);
    template.querySelector('.pending-tool').textContent = item.tool;
    // A message to another person is shown the way it will arrive: who gets it, and the exact words.
    const args = item.arguments || {};
    const outbound = typeof args.message === 'string' && typeof args.to === 'string' && (item.tool === 'whatsapp' || args.action === 'send_reminder');
    template.querySelector('.pending-args').textContent = outbound
      ? `Send WhatsApp to ${args.to}\n\n${args.message}`
      : Object.entries(args).map(([key, value]) => `${key}: ${value !== null && typeof value === 'object' ? JSON.stringify(value) : value}`).join('\n');
    template.querySelector('.approve').addEventListener('click', () => resolvePending(item.id, true));
    template.querySelector('.deny').addEventListener('click', () => resolvePending(item.id, false));
    log.append(template);
  }
  log.scrollTop = log.scrollHeight;
}

function renderThread(messages) {
  log.querySelectorAll('.msg').forEach((node) => node.remove());
  const intro = $('chatIntro');
  if (intro) intro.hidden = messages.length > 0;
  for (const entry of messages) log.append(renderMessage(entry));
  renderPending();
  log.scrollTop = messages.length ? log.scrollHeight : 0;
}

function renderThreads(list) {
  const container = $('threadList');
  container.textContent = '';
  $('threadsEmpty').hidden = list.length > 0;
  for (const thread of list) {
    const li = document.createElement('li');
    if (thread.id === threadId) li.setAttribute('aria-current', 'true');
    if (thread.main) li.classList.add('is-main');
    const button = document.createElement('button');
    button.type = 'button';
    const title = document.createElement('span');
    title.className = 'thread-title';
    title.textContent = thread.main ? 'Main' : (thread.title || 'Untitled');
    button.append(title);
    const when = document.createElement('span');
    when.className = 'thread-when';
    when.textContent = relativeTime(thread.updatedAt);
    button.append(when);
    button.addEventListener('click', () => { setHistory(false); openThread(thread.id); });
    li.append(button);
    container.append(li);
  }
}

async function refreshThreads() {
  const data = await api('GET', '/assistant.php?view=threads');
  renderThreads(data.threads || []);
}

async function openThread(id) {
  if (busy) return;
  threadId = id;
  setStatus('Loading…');
  try {
    const data = await api('GET', `/assistant.php?view=thread&thread=${id}`);
    pending = data.pending || [];
    renderThread(data.messages || []);
    await refreshThreads();
    setStatus('');
  } catch (error) {
    setStatus(error.message);
  }
}

async function newThread() {
  if (busy) return;
  try {
    const data = await api('POST', '/assistant.php', { action: 'new_thread' });
    threadId = data.thread.id;
    pending = [];
    renderThread([]);
    await refreshThreads();
    promptBar?.focus();
  } catch (error) {
    setStatus(error.message);
  }
}

async function resolvePending(id, approve) {
  if (busy) return;
  setBusy(true);
  setStatus(approve ? 'Approving…' : 'Cancelling…');
  try {
    const data = await api('POST', '/assistant.php', { action: 'approve', thread: threadId, pending_id: id, approve });
    pending = data.pending || [];
    renderThread(data.messages || []);
    await refreshThreads();
    setStatus(pending.length ? 'Still waiting for approval.' : '');
  } catch (error) {
    setStatus(error.message);
  } finally {
    setBusy(false);
  }
}

// Page changes (open a page, start a pomodoro) run in the shell, which owns the routes and the timer.
function relayActions(actions) {
  if (!Array.isArray(actions) || parent === window) return;
  for (const action of actions) parent.postMessage({ type: 'lifeos-ui', action }, location.origin);
}

async function send(text) {
  const message = text.trim();
  if (message === '' || busy) return;
  setBusy(true);
  setStatus('');
  showLoader(true);
  controller = new AbortController();
  let outcome = 'done';
  const intro = $('chatIntro');
  if (intro) intro.hidden = true;
  const optimistic = renderMessage({ role: 'user', content: message });
  log.append(optimistic);
  log.scrollTop = log.scrollHeight;
  try {
    if (threadId === null) {
      const created = await api('POST', '/assistant.php', { action: 'new_thread' }, controller.signal);
      threadId = created.thread.id;
    }
    const data = await api('POST', '/assistant.php', { action: 'send', thread: threadId, message }, controller.signal);
    relayActions(data.actions);
    pending = data.pending || [];
    renderThread(data.messages || []);
    await refreshThreads();
    if (data.status === 'max_steps') setStatus('Stopped after several tool steps. Ask me to continue.');
    else if (data.status === 'pending') setStatus('Waiting for your approval.');
    if (data.status !== 'pending' && data.status !== 'max_steps') setStatus('');
  } catch (error) {
    if (error.name === 'AbortError') {
      outcome = 'error';
      setStatus('Stopped. The assistant may still finish the step it was on; reload the chat to see it.');
    } else {
      outcome = 'error';
      setStatus(error.message);
      log.append(renderMessage({ role: 'assistant', content: `That did not go through: ${error.message}` }));
      log.scrollTop = log.scrollHeight;
    }
  } finally {
    controller = null;
    showLoader(false);
    setBusy(false);
  }
}

function setHistory(open) {
  threadsPanel.hidden = !open;
  page.dataset.history = open ? 'open' : 'closed';
  $('toggleThreads').setAttribute('aria-expanded', String(open));
}

function mount() {
  promptBar = createPromptBar(composer, {
    placeholder: 'Ask, or log something — e.g. “20 beli kopken jago”',
    sources: [
      { key: 'notion', name: 'Notion', description: 'Search and write pages', icon: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>' },
      { key: 'tasks', name: 'Tasks', description: 'Notion Task Database', icon: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11M3.5 6l1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/></svg>' },
      { key: 'notes', name: 'Notes', description: 'Notion Notes Database', icon: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>' },
    ],
    commands: [
      { key: 'tasks', name: '/tasks', description: 'What is open and due' },
      { key: 'summarize', name: '/summarize', description: 'Digest the thread so far' },
      { key: 'plan', name: '/plan', description: 'Plan my day from my tasks' }
    ],
    models: [],
    onSend: (text) => send(text),
    onStop: () => controller?.abort()
  });
  $('newThread').addEventListener('click', () => { setHistory(false); newThread(); });
  $('toggleThreads').addEventListener('click', () => setHistory(threadsPanel.hidden));
  // The conversation list is a popover under the top bar: it closes on a pick, Escape or a click elsewhere.
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !threadsPanel.hidden) { setHistory(false); $('toggleThreads').focus(); } });
  document.addEventListener('click', (event) => { if (!threadsPanel.hidden && !event.target.closest('#threads, #toggleThreads')) setHistory(false); });
  document.querySelectorAll('[data-suggest]').forEach((button) =>
    button.addEventListener('click', () => send(button.dataset.suggest)));
  globalThis.addEventListener('message', (event) => {
    if (event.origin === location.origin && event.data?.type === 'lifeos-open-assistant') send(event.data.message || '');
    if (event.origin === location.origin && event.data?.type === 'lifeos-assistant-refresh' && !busy && mainId !== null && threadId === mainId) openThread(mainId);
  });
}

async function boot() {
  csrf = await csrfFrom();
  mount();
  try {
    const settings = await api('GET', '/assistant.php?view=settings');
    if (!settings.ready) {
      setConnection('warn', 'Not configured');
      setStatus('Open Settings → Assistant to choose a model and connect Notion.');
    } else {
      modelName = settings.model || '';
      setConnection('ok', 'Ready');
      const modelChip = $('modelChip');
      modelChip.textContent = settings.model || settings.provider;
      modelChip.title = settings.provider;
      modelChip.hidden = false;
      $('notionChip').hidden = !settings.hasNotionToken;
    }
    // The Assistant tab always opens on the Main conversation.
    const main = await api('GET', '/assistant.php?view=main');
    mainId = main.thread.id;
    threadId = mainId;
    pending = main.pending || [];
    renderThread(main.messages || []);
    await refreshThreads();
  } catch (error) {
    setConnection('bad', 'Unavailable');
    setStatus(error.message);
  }
  promptBar?.focus();
}

boot();
