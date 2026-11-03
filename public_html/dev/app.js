// /dev: the list of commands the assistant finishes with Jev alone. Drawn from
// /assistant.php?view=jev, which reads the same catalog the dispatcher uses.
const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const APPROVAL = {
  read: ['Never asks', 'read'],
  write: ['Held in Everything mode', 'write'],
  money: ['Held in Everything mode, or when the tool needs a click', 'money']
};

let data = null;
let active = 'All';

function example(text) {
  const button = el('button', 'example', text);
  button.type = 'button';
  button.title = 'Copy';
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); button.dataset.copied = 'true'; } catch { button.dataset.copied = 'failed'; }
    setTimeout(() => { delete button.dataset.copied; }, 1200);
  });
  return button;
}

function row(entry) {
  const tr = el('tr');
  tr.dataset.search = [entry.intent, entry.title, entry.does, ...entry.examples].join(' ').toLowerCase();

  const name = el('td');
  name.dataset.label = 'Command';
  name.append(el('strong', 'title', entry.title), el('code', 'intent', entry.intent));

  const examples = el('td', 'examples');
  examples.dataset.label = 'Examples';
  for (const text of entry.examples) examples.append(example(text));

  const does = el('td', null, entry.does);
  does.dataset.label = 'What it does';

  const [label, kind] = APPROVAL[entry.kind] || APPROVAL.write;
  const approval = el('td');
  approval.dataset.label = 'Approval';
  approval.append(el('span', 'tag', label));
  approval.firstChild.dataset.kind = kind;

  const llm = el('td', 'llm', entry.llm);
  llm.dataset.label = 'Goes to the LLM when';

  tr.append(name, examples, does, approval, llm);
  return tr;
}

function renderGroups() {
  const host = $('groups');
  host.textContent = '';
  for (const group of data.groups) {
    const section = el('section', 'block');
    section.dataset.group = group.name;
    section.append(el('h2', null, group.name));
    const table = el('table', 'grid');
    const head = el('thead');
    const headRow = el('tr');
    for (const name of ['Command', 'Examples', 'What it does', 'Approval', 'Goes to the LLM when']) {
      const th = el('th', null, name);
      th.scope = 'col';
      headRow.append(th);
    }
    head.append(headRow);
    const body = el('tbody');
    for (const entry of group.entries) body.append(row(entry));
    table.append(head, body);
    section.append(table);
    host.append(section);
  }
}

function renderTabs() {
  const tabs = $('tabs');
  tabs.textContent = '';
  for (const name of ['All', ...data.groups.map((group) => group.name), 'Fixed rules', 'Always the LLM']) {
    const button = el('button', 'tab', name);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(name === active));
    button.addEventListener('click', () => { active = name; renderTabs(); applyFilter(); });
    tabs.append(button);
  }
}

function applyFilter() {
  const needle = $('filter').value.trim().toLowerCase();
  let shown = 0;
  for (const section of document.querySelectorAll('#groups .block')) {
    const inGroup = active === 'All' || active === section.dataset.group;
    let any = 0;
    for (const tr of section.querySelectorAll('tbody tr')) {
      const match = inGroup && (needle === '' || tr.dataset.search.includes(needle));
      tr.hidden = !match;
      if (match) any++;
    }
    section.hidden = any === 0;
    shown += any;
  }
  const only = (id, name) => { $(id).hidden = !(active === 'All' || active === name) || needle !== ''; };
  only('rulesBlock', 'Fixed rules');
  only('llmBlock', 'Always the LLM');
  only('howBlock', 'All');
  $('empty').hidden = shown > 0 || (active === 'Fixed rules' || active === 'Always the LLM') || needle === '';
}

function renderStatic() {
  const rules = $('rules');
  for (const rule of data.rules) {
    const tr = el('tr');
    const name = el('td'); name.dataset.label = 'Command'; name.append(el('strong', 'title', rule.title));
    const examples = el('td', 'examples'); examples.dataset.label = 'Examples';
    for (const text of rule.examples) examples.append(example(text));
    const does = el('td', null, rule.does); does.dataset.label = 'What it does';
    tr.append(name, examples, does);
    rules.append(tr);
  }
  for (const text of data.llm_only) $('llmOnly').append(el('li', null, text));
  const t = data.thresholds;
  const items = [
    ['Intent confidence', `${t.intent} or higher`],
    ['Transaction happened (ledger entries)', `${t.transaction} or higher`],
    ['Risk score, most intents', `${t.risk} or lower`],
    ['Risk score, balance corrections and transfers', `${t.money_risk} or lower`]
  ];
  for (const [term, value] of items) {
    const wrap = el('div');
    wrap.append(el('dt', null, term), el('dd', null, value));
    $('thresholds').append(wrap);
  }
}

async function boot() {
  try {
    const response = await fetch('/assistant.php?view=jev', { headers: { Accept: 'application/json' }, cache: 'no-store', redirect: 'error' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || `Request failed (${response.status})`);
    data = payload.data ?? payload;
  } catch (error) {
    $('status').textContent = 'Unavailable';
    $('status').dataset.state = 'bad';
    $('empty').textContent = error.message;
    $('empty').hidden = false;
    return;
  }
  const status = $('status');
  status.dataset.state = data.ready ? 'ok' : 'warn';
  status.textContent = data.ready ? 'Jev connected' : 'Jev off: add the Typesafe key in Settings';
  $('count').textContent = `${data.count} commands`;
  $('count').hidden = false;
  renderGroups();
  renderTabs();
  renderStatic();
  applyFilter();
  $('filter').addEventListener('input', applyFilter);
}

boot();
