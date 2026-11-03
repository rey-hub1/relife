// Task app over the user's Notion Task Database (task-notion.php).
// Notion answers in a second or more, so the list is painted from the copy this browser
// saved last time and revalidated in the background. Edits show up at once and are sent
// to Notion in order; a failed edit rolls itself back.
const CACHE_KEY = 'lifeos_state_cache_tasks'; // the login page clears every lifeos_state_cache* key
const UI_KEY = 'lifeos_task_ui_v1';
const STALE_AFTER = 60000;
const $ = id => document.getElementById(id);
const escapeHtml = globalThis.lifeOsHtml.escapeHtml;

const SORTS = ['smart', 'due', 'created', 'title'];
const ICONS = {
  all: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  upcoming: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/>',
  done: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
// Tasks the habit sync writes carry this Tipe (lib/habit_notion.php); the row says so in a badge.
const HABIT_TIPE = 'habit';
const isHabit = task => (task.tipe || '').trim().toLowerCase() === HABIT_TIPE;
const HABIT_BADGE = '<span class="habit-badge" title="This task comes from a habit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>Habit</span>';
const VIEWS = [
  {id: 'open', name: 'Open', hint: 'Everything that is not done yet.', icon: 'all'},
  {id: 'today', name: 'Today', hint: 'Due today, plus anything overdue.', icon: 'today'},
  {id: 'upcoming', name: 'Upcoming', hint: 'Everything with a due date, soonest first.', icon: 'upcoming'},
  {id: 'done', name: 'Completed', hint: 'Finished tasks, newest first.', icon: 'done'}
];

// Due dates are plain calendar days, compared in the viewer's local time.
const dayKey = (date = new Date()) => date.toLocaleDateString('en-CA');
const addDays = days => { const date = new Date(); date.setDate(date.getDate() + days); return dayKey(date); };
function dueLabel(due) {
  if (!due) return '';
  if (due === dayKey()) return 'Today';
  if (due === addDays(1)) return 'Tomorrow';
  if (due === addDays(-1)) return 'Yesterday';
  const date = new Date(`${due}T00:00`);
  return date.toLocaleDateString(undefined, {month: 'short', day: 'numeric', ...(date.getFullYear() !== new Date().getFullYear() ? {year: 'numeric'} : {})});
}
const dueState = task => !task.dueDate || task.done ? '' : task.dueDate < dayKey() ? 'overdue' : task.dueDate === dayKey() ? 'today' : '';

// Rows come from Notion or from localStorage; neither is trusted to be well formed.
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const names = value => (Array.isArray(value) ? value : []).filter(item => typeof item === 'string' && item).map(item => item.slice(0, 100));
const normalize = task => task && typeof task.id === 'string' && task.id ? {
  id: task.id,
  title: text(task.title, 300),
  done: task.done === true,
  dueDate: isDay(task.dueDate) ? task.dueDate : null,
  date: isDay(task.date) ? task.date : null,
  tipe: text(task.tipe, 100).trim() || null,
  url: /^https:\/\//.test(task.url || '') ? task.url : '',
  createdTime: typeof task.createdTime === 'string' ? task.createdTime : null
} : null;

const readJson = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
function readCache() {
  const saved = readJson(CACHE_KEY);
  if (!Array.isArray(saved?.tasks)) return null;
  return {tasks: saved.tasks.map(normalize).filter(Boolean), tipeOptions: names(saved.tipeOptions), hasMore: saved.hasMore === true};
}

document.addEventListener('DOMContentLoaded', () => {
  const cached = readCache();
  const ui = readJson(UI_KEY) || {};
  const data = {
    tasks: cached?.tasks ?? [],
    tipeOptions: cached?.tipeOptions ?? [],
    hasMore: cached?.hasMore ?? false,
    view: typeof ui.view === 'string' && (VIEWS.some(view => view.id === ui.view) || ui.view.startsWith('tipe:')) ? ui.view : 'open',
    sort: SORTS.includes(ui.sort) ? ui.sort : 'smart'
  };
  let loaded = !!cached;   // real rows are on screen, cached or fresh
  let loadError = '';
  let offline = false;     // the last refresh failed and the cached copy is showing
  let saveFailed = false;
  let selectedId = null;
  let query = '';
  let mutations = 0;       // bumps on every edit so a refresh that raced one is discarded
  let inflight = 0;
  let tempSeq = 0;
  let refreshing = null;
  let lastRefresh = 0;
  let queue = Promise.resolve();

  const status = $('saveStatus');
  const setStatus = (state, label) => { status.dataset.state = state; status.textContent = label; };
  const idleStatus = () => {
    if (inflight || refreshing) return;
    if (saveFailed) setStatus('failed', 'Save failed');
    else if (!loaded && loadError) setStatus('failed', 'Could not load');
    else if (offline) setStatus('failed', 'Offline, saved copy');
    else setStatus('saved', 'Saved');
  };

  // A date field shows its value, or says it is empty; the browser's dd/mm/yyyy stays hidden.
  const syncDate = input => input.closest('.date-field').toggleAttribute('data-empty', !input.value);
  const setDate = (input, value) => { input.value = value || ''; syncDate(input); };
  for (const id of ['quickDue', 'detailDue', 'detailDate']) for (const type of ['input', 'change']) $(id).addEventListener(type, () => syncDate($(id)));
  const remember = () => {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({tasks: data.tasks.filter(task => !task.pending), tipeOptions: data.tipeOptions, hasMore: data.hasMore}));
      localStorage.setItem(UI_KEY, JSON.stringify({view: data.view, sort: data.sort}));
    } catch { /* The saved copy is optional; a full or blocked store only costs speed. */ }
  };

  let toastTimer;
  function toast(message, action) {
    const box = $('toast');
    box.innerHTML = `<span>${escapeHtml(message)}</span>${action ? '<button type="button">Undo</button>' : ''}`;
    if (action) box.querySelector('button').onclick = () => { action(); box.classList.remove('show'); };
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), action ? 6000 : 4000);
  }
  const confirmDialog = (options, fallback) => {
    const dialog = window.appDialog || window.parent?.appDialog;
    return dialog ? dialog.confirm(options) : Promise.resolve(confirm(fallback));
  };

  const api = async body => {
    const options = {cache: 'no-store', redirect: 'error', headers: {Accept: 'application/json'}};
    if (body) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.headers['X-CSRF-Token'] = await appStorage.csrfToken();
      options.body = JSON.stringify(body);
    }
    const response = await fetch('/task-notion.php', options);
    const payload = await response.json().catch(() => null);
    if (response.status === 401) {
      try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
      window.top.location.reload();
    }
    if (!response.ok || !payload) {
      const error = new Error(payload?.error?.message || `Notion request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return payload.data;
  };
  // Sends run one at a time, in the order they were made. The queue itself never rejects.
  const enqueue = job => { const run = queue.then(job); queue = run.catch(() => {}); return run; };

  const findTask = id => data.tasks.find(task => task.id === id);
  const viewTipe = view => view.startsWith('tipe:') ? view.slice(5) : null;
  const tipeNames = () => {
    const all = [...data.tipeOptions];
    for (const task of data.tasks) if (task.tipe && !all.includes(task.tipe)) all.push(task.tipe);
    return all;
  };
  const matchesQuery = task => !query || `${task.title}\n${task.tipe || ''}`.toLocaleLowerCase().includes(query);

  function inView(task, view) {
    if (view === 'done') return task.done;
    if (task.done) return false;
    if (view === 'open') return true;
    if (view === 'today') return !!task.dueDate && task.dueDate <= dayKey();
    if (view === 'upcoming') return !!task.dueDate;
    return (task.tipe || '') === viewTipe(view);
  }
  // Completed tasks stay reachable under the Open view and each Tipe, in a collapsed section.
  const doneInView = view => view === 'open' || viewTipe(view) !== null
    ? data.tasks.filter(task => task.done && (view === 'open' || (task.tipe || '') === viewTipe(view)))
    : [];

  function sortTasks(tasks) {
    const byDue = (a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
    const byCreated = (a, b) => (b.createdTime || '').localeCompare(a.createdTime || '');
    const compare = {
      smart: (a, b) => byDue(a, b) || byCreated(a, b),
      due: (a, b) => byDue(a, b) || a.title.localeCompare(b.title, undefined, {sensitivity: 'base'}),
      created: byCreated,
      title: (a, b) => a.title.localeCompare(b.title, undefined, {sensitivity: 'base'})
    }[data.view === 'upcoming' ? 'due' : data.sort];
    return [...tasks].sort(compare);
  }

  // One ledger line: check, name, Tipe and due date. The date is the measured column, so a due
  // date keeps its own cell even when the Tipe is empty.
  function taskRow(task) {
    const state = dueState(task);
    const habit = isHabit(task);
    // A habit task wears the badge in every view, so its Tipe column stays empty rather than repeating "Habit".
    const tipe = !habit && task.tipe && viewTipe(data.view) !== task.tipe ? escapeHtml(task.tipe) : '';
    const due = task.dueDate
      ? `<time class="task-due ${state}" datetime="${task.dueDate}">${state === 'overdue' ? '<span class="sr-only">Overdue </span>' : ''}${escapeHtml(dueLabel(task.dueDate))}</time>`
      : '<span class="task-due"></span>';
    const date = task.date && task.date !== task.dueDate ? `<span class="task-sub">Date <time datetime="${task.date}">${escapeHtml(dueLabel(task.date))}</time></span>` : '';
    return `<li class="task${task.done ? ' done' : ''}${task.id === selectedId ? ' selected' : ''}${task.pending ? ' pending' : ''}" data-id="${escapeHtml(task.id)}">
      <label class="check" title="${task.done ? 'Mark as not done' : 'Mark complete'}"><input type="checkbox" data-toggle ${task.done ? 'checked' : ''}${task.pending ? ' disabled' : ''}><span aria-hidden="true"></span><span class="sr-only">${escapeHtml(task.title)}</span></label>
      <div class="task-body"><div class="task-headline"><button type="button" class="task-title" data-open dir="auto">${escapeHtml(task.title)}</button>${habit ? HABIT_BADGE : ''}</div>${date}</div>
      <span class="task-tipe" dir="auto">${tipe}</span>
      ${due}
    </li>`;
  }

  function renderSidebar() {
    const counts = Object.fromEntries(VIEWS.map(view => [view.id, data.tasks.filter(task => inView(task, view.id)).length]));
    const overdue = data.tasks.filter(task => dueState(task) === 'overdue').length;
    $('viewList').innerHTML = VIEWS.map(view => `<button type="button" class="view-item" data-view="${view.id}" aria-current="${data.view === view.id}">${icon(view.icon)}<span class="view-name">${view.name}</span><span class="view-count${view.id === 'today' && overdue ? ' alert' : ''}">${loaded && view.id !== 'done' ? counts[view.id] || '' : ''}</span></button>`).join('');
    const tipes = tipeNames();
    if (data.tasks.some(task => !task.done && !task.tipe)) tipes.push('');
    $('customLists').innerHTML = tipes.map(name => `<button type="button" class="view-item" data-view="${escapeHtml(`tipe:${name}`)}" aria-current="${data.view === `tipe:${name}`}"><span class="view-name" dir="auto">${escapeHtml(name || 'No tipe')}</span><span class="view-count">${data.tasks.filter(task => !task.done && (task.tipe || '') === name).length || ''}</span></button>`).join('');
  }

  function renderTasks() {
    const view = VIEWS.find(item => item.id === data.view);
    const tipe = viewTipe(data.view);
    $('viewTitle').textContent = view ? view.name : tipe || 'No tipe';
    $('viewTitle').dir = 'auto';
    const openCount = view ? 0 : data.tasks.filter(task => inView(task, data.view)).length;
    const hint = query ? `Showing matches for “${query}”.` : view ? view.hint : `${openCount} open task${openCount === 1 ? '' : 's'}.`;
    $('viewHint').textContent = data.hasMore && loaded ? `${hint} Showing the 100 newest tasks.` : hint;
    $('sortSelect').value = data.sort;
    $('sortSelect').hidden = data.view === 'upcoming';
    $('quickAdd').hidden = data.view === 'done';
    if (!loaded && !loadError) return; // nothing real to show yet: keep the loading placeholders

    const open = sortTasks(data.tasks.filter(task => inView(task, data.view) && matchesQuery(task)));
    $('taskList').innerHTML = (data.view === 'done' ? open.sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || '')) : open).map(taskRow).join('');
    const done = doneInView(data.view).filter(matchesQuery).sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || ''));
    $('doneSection').hidden = !done.length;
    $('doneLabel').textContent = 'Completed';
    $('doneCount').textContent = String(done.length);
    $('doneList').innerHTML = done.map(taskRow).join('');

    const empty = !open.length;
    $('emptyState').hidden = !empty;
    $('emptyState').dataset.state = loaded ? 'empty' : 'error';
    if (empty) {
      $('emptyTitle').textContent = !loaded ? 'Could not load tasks' : query ? 'No matching tasks' : data.view === 'done' ? 'Nothing completed yet' : data.view === 'today' ? 'Nothing due today' : 'All clear';
      $('emptyText').textContent = !loaded ? `${loadError} Press Refresh to try again.` : query ? 'Try a different search.' : data.view === 'done' ? 'Finished tasks will collect here.' : 'Add a task above to get started.';
    }
    $('openCount').textContent = loaded ? `${data.tasks.filter(task => !task.done).length} open` : '';
  }

  function renderTipeOptions() {
    const options = tipeNames();
    const fill = (select, first, wanted) => {
      select.innerHTML = `<option value="">${first}</option>${options.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')}`;
      select.value = options.includes(wanted) ? wanted : '';
    };
    fill($('quickTipe'), 'No tipe', $('quickTipe').value);
    const task = findTask(selectedId);
    fill($('detailTipe'), 'No tipe', task?.tipe);
  }

  const fitTitle = () => { const title = $('detailTitle'); title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };

  function renderDetail() {
    const task = findTask(selectedId);
    $('taskDetail').hidden = !task;
    document.querySelector('.task-workspace').classList.toggle('has-detail', !!task);
    if (!task) return;
    const active = document.activeElement;
    if (active !== $('detailTitle')) $('detailTitle').value = task.title;
    $('detailTitle').classList.toggle('done', task.done);
    $('detailDone').checked = task.done;
    $('detailHabit').hidden = !isHabit(task);
    if (isHabit(task)) $('detailHabit').innerHTML = `${HABIT_BADGE}<span>Ticking this task checks the habit in.</span>`;
    if (active !== $('detailDue')) setDate($('detailDue'), task.dueDate);
    if (active !== $('detailDate')) setDate($('detailDate'), task.date);
    const created = task.createdTime ? new Date(task.createdTime).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : '';
    $('detailMeta').innerHTML = `${created ? `<span>Created ${escapeHtml(created)}</span>` : ''}${task.url ? `<a href="${escapeHtml(task.url)}" target="_blank" rel="noopener noreferrer">Open in Notion</a>` : ''}`;
    requestAnimationFrame(fitTitle);
  }

  function render() {
    // A Tipe that disappeared from Notion is no longer a place to land.
    if (loaded && viewTipe(data.view) !== null && viewTipe(data.view) !== '' && !tipeNames().includes(viewTipe(data.view))) data.view = 'open';
    if (selectedId && !findTask(selectedId)) selectedId = null;
    renderSidebar();
    renderTasks();
    renderTipeOptions();
    renderDetail();
  }

  // Revalidate against Notion. A snapshot that may predate one of our edits is dropped.
  function refresh() {
    if (refreshing) return refreshing;
    $('refreshBtn').disabled = true;
    setStatus('syncing', loaded ? 'Syncing…' : 'Loading…');
    refreshing = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await queue;
        const seen = mutations;
        const result = await api();
        if (seen !== mutations || inflight) continue;
        data.tasks = (Array.isArray(result.tasks) ? result.tasks : []).map(normalize).filter(Boolean);
        data.tipeOptions = names(result.tipeOptions);
        data.hasMore = result.hasMore === true;
        loaded = true; loadError = ''; offline = false; lastRefresh = Date.now();
        remember();
        render();
        return;
      }
    })().catch(error => {
      offline = loaded;
      loadError = error.message;
      if (!loaded) render();
      else toast('Could not reach Notion. Showing the saved copy.');
    }).finally(() => { refreshing = null; $('refreshBtn').disabled = false; idleStatus(); });
    return refreshing;
  }

  // An edit shows at once; Notion confirms later. If it refuses, only the fields we changed roll back.
  function mutate(task, patch) {
    const before = Object.fromEntries(Object.keys(patch).map(key => [key, task[key]]));
    Object.assign(task, patch);
    mutations++; inflight++;
    setStatus('saving', 'Saving…');
    render();
    return enqueue(() => api({action: 'update', id: task.id, ...patch})).then(
      () => { saveFailed = false; },
      error => { Object.assign(task, before); saveFailed = true; toast(`Could not save: ${error.message}`); }
    ).finally(() => { inflight--; remember(); render(); idleStatus(); });
  }
  function setDone(task, done) {
    mutate(task, {done});
    if (done) toast('Task completed', () => setDone(task, false));
  }

  // Notion cannot destroy a row: deleting sends it to the trash, where Notion can restore it.
  function trash(tasks) {
    data.tasks = data.tasks.filter(task => !tasks.includes(task));
    if (tasks.some(task => task.id === selectedId)) selectedId = null;
    mutations++; inflight++;
    setStatus('saving', 'Saving…');
    render();
    return enqueue(async () => {
      const failed = [];
      for (const task of tasks) {
        try { await api({action: 'delete', id: task.id}); } catch (error) { failed.push({task, error}); }
      }
      return failed;
    }).then(failed => {
      saveFailed = failed.length > 0;
      if (!failed.length) return;
      data.tasks.push(...failed.map(item => item.task));
      toast(`Could not delete ${failed.length} task${failed.length === 1 ? '' : 's'}: ${failed[0].error.message}`);
    }).finally(() => { inflight--; remember(); render(); idleStatus(); });
  }

  // Sidebar
  for (const container of [$('viewList'), $('customLists')]) container.addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (!button) return;
    data.view = button.dataset.view;
    $('quickTipe').value = viewTipe(data.view) || '';
    remember();
    render();
  });
  $('refreshBtn').onclick = () => { refresh(); };

  // Task list
  $('quickAdd').onsubmit = event => {
    event.preventDefault();
    const title = $('quickTitle').value.trim();
    if (!title) return;
    const tipe = $('quickTipe').value || null;
    const dueDate = $('quickDue').value || (data.view === 'today' ? dayKey() : null);
    const temp = {id: `tmp-${++tempSeq}`, title, done: false, dueDate, date: null, tipe, url: '', createdTime: new Date().toISOString(), pending: true};
    data.tasks.push(temp);
    $('quickTitle').value = ''; setDate($('quickDue'), '');
    mutations++; inflight++;
    setStatus('saving', 'Saving…');
    render();
    enqueue(() => api({action: 'create', title, ...(dueDate ? {dueDate} : {}), ...(tipe ? {tipe} : {})})).then(row => {
      const real = normalize(row);
      const index = data.tasks.indexOf(temp);
      if (index >= 0) { if (real) data.tasks[index] = real; else data.tasks.splice(index, 1); }
      if (selectedId === temp.id) selectedId = real?.id ?? null;
      saveFailed = false;
    }, error => {
      data.tasks.splice(data.tasks.indexOf(temp), 1);
      if (!$('quickTitle').value) $('quickTitle').value = title;
      saveFailed = true;
      toast(`Could not add the task: ${error.message}`);
    }).finally(() => { inflight--; remember(); render(); idleStatus(); });
  };
  $('sortSelect').onchange = () => { data.sort = $('sortSelect').value; remember(); render(); };
  for (const container of [$('taskList'), $('doneList')]) {
    container.addEventListener('change', event => {
      if (!event.target.matches('[data-toggle]')) return;
      const task = findTask(event.target.closest('.task').dataset.id);
      if (task && !task.pending) setDone(task, event.target.checked);
    });
    container.addEventListener('click', event => {
      const row = event.target.closest('.task');
      if (!row || event.target.closest('.check') || row.classList.contains('pending')) return;
      selectedId = row.dataset.id === selectedId && !event.target.closest('[data-open]') ? null : row.dataset.id;
      render();
    });
  }
  $('clearDoneBtn').onclick = async event => {
    event.preventDefault();
    const done = doneInView(data.view).filter(task => !task.pending);
    if (!done.length) return;
    const message = `${done.length} completed task${done.length === 1 ? '' : 's'} will move to the Notion trash, where Notion can restore ${done.length === 1 ? 'it' : 'them'}.`;
    if (!await confirmDialog({title: 'Clear completed tasks?', message, confirmLabel: 'Move to trash', tone: 'danger'}, message)) return;
    trash(done);
  };

  // Detail panel
  const current = () => { const task = findTask(selectedId); return task && !task.pending ? task : null; };
  $('closeDetail').onclick = () => { selectedId = null; render(); };
  // Where the detail is a drawer, a click on the scrim (the workspace itself) closes it.
  document.querySelector('.task-workspace').addEventListener('click', event => { if (event.target === event.currentTarget && selectedId) { selectedId = null; render(); } });
  $('detailDone').onchange = () => { const task = current(); if (task) setDone(task, $('detailDone').checked); };
  // The name is sent when typing pauses or the field loses focus, not on every keystroke.
  let titleTimer;
  const sendTitle = () => {
    clearTimeout(titleTimer);
    const task = current(); if (!task) return;
    const title = $('detailTitle').value.replace(/\n/g, ' ').trim();
    if (!title) { $('detailTitle').value = task.title; return; }
    if (title !== task.title) mutate(task, {title});
  };
  $('detailTitle').addEventListener('input', () => { fitTitle(); clearTimeout(titleTimer); titleTimer = setTimeout(sendTitle, 1200); });
  $('detailTitle').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); $('detailTitle').blur(); } });
  $('detailTitle').addEventListener('blur', sendTitle);
  $('detailDue').onchange = () => { const task = current(); if (task) mutate(task, {dueDate: $('detailDue').value || null}); };
  $('detailDate').onchange = () => { const task = current(); if (task) mutate(task, {date: $('detailDate').value || null}); };
  $('detailTipe').onchange = () => { const task = current(); if (task) mutate(task, {tipe: $('detailTipe').value || null}); };
  $('deleteTask').onclick = async () => {
    const task = current(); if (!task) return;
    const message = `“${task.title}” will move to the Notion trash, where Notion can restore it.`;
    if (!await confirmDialog({title: 'Delete task?', message, confirmLabel: 'Delete', tone: 'danger'}, message)) return;
    trash([task]);
  };

  // Search and keyboard shortcuts
  $('searchInput').addEventListener('input', () => { query = $('searchInput').value.trim().toLocaleLowerCase(); renderTasks(); });
  document.addEventListener('keydown', event => {
    const typing = event.target.closest('input, textarea, select, [contenteditable]');
    if (event.key === '/' && !typing) { event.preventDefault(); $('searchInput').focus(); }
    else if (event.key.toLowerCase() === 'n' && !typing && !event.metaKey && !event.ctrlKey) { event.preventDefault(); $('quickTitle').focus(); }
    else if (event.key === 'Escape' && selectedId && !typing) { selectedId = null; render(); }
    else if (event.key === 'Escape' && event.target === $('searchInput')) { $('searchInput').value = ''; query = ''; renderTasks(); $('searchInput').blur(); }
  });

  // Coming back to the tab (or to this app inside the shell) re-checks Notion once the copy is a minute old.
  const refreshIfStale = () => { if (!document.hidden && Date.now() - lastRefresh > STALE_AFTER) refresh(); };
  document.addEventListener('visibilitychange', refreshIfStale);
  if ('IntersectionObserver' in window) new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) refreshIfStale(); }).observe(document.querySelector('.app'));

  // Keep "Today" and overdue markers right when the page stays open past midnight.
  let renderedDay = dayKey();
  setInterval(() => { if (dayKey() !== renderedDay) { renderedDay = dayKey(); render(); } }, 60000);

  addEventListener('resize', () => { if (selectedId) fitTitle(); });
  render();
  $('quickTipe').value = viewTipe(data.view) || '';
  refresh();
});
