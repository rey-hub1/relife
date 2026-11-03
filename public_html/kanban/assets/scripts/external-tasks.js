// Tasks from the Goals and Task apps, shown in the main kanban (All projects) next to its cards.
// They belong to no board, so each one sits in the To Do group or the Done group, and the
// checkbox is the only way to change it: ticking it writes done back to the app it came from.
const GOALS_STORE_KEY = 'edi_goals_v1';
const TODOS_STORE_KEY = 'edi_todos_v1';

function readStore(key) {
  try {
    const parsed = JSON.parse(appStorage.getItem(key));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Each task: {source: 'goal' | 'todo', id, goalId?, title, done, due, origin}.
function getExternalTasks() {
  const tasks = [];
  (readStore(GOALS_STORE_KEY).goals || []).forEach(goal => (goal.tasks || []).forEach(task => {
    if (!task || typeof task.id !== 'string') return;
    tasks.push({
      source: 'goal', id: task.id, goalId: String(goal.id), title: task.title || 'Untitled',
      done: task.done === true, due: task.dueDate || goal.deadline || '', origin: goal.title || 'Goal',
    });
  }));
  const todos = readStore(TODOS_STORE_KEY);
  const listNames = new Map((todos.lists || []).map(list => [list.id, list.name]));
  (todos.tasks || []).forEach(task => {
    if (!task || typeof task.id !== 'string') return;
    tasks.push({
      source: 'todo', id: task.id, title: task.title || 'Untitled', done: task.done === true,
      due: task.due || '', origin: listNames.get(task.listId) || 'Inbox',
    });
  });
  return tasks;
}

// Writes the done state into the app that owns the task. Returns false if it is gone.
function setExternalTaskDone(task, done) {
  if (task.source === 'goal') {
    const data = readStore(GOALS_STORE_KEY);
    const goal = (data.goals || []).find(item => String(item.id) === task.goalId);
    const item = goal?.tasks?.find(entry => entry.id === task.id);
    if (!item) return false;
    item.done = done;
    goal.updatedAt = new Date().toISOString();
    appStorage.setItem(GOALS_STORE_KEY, JSON.stringify(data));
    return true;
  }
  const data = readStore(TODOS_STORE_KEY);
  const item = (data.tasks || []).find(entry => entry.id === task.id);
  if (!item) return false;
  const now = Date.now();
  item.done = done;
  item.completedAt = done ? now : null;
  item.updatedAt = now;
  appStorage.setItem(TODOS_STORE_KEY, JSON.stringify(data));
  return true;
}

// Removes the task from the app that owns it. Returns false if it is already gone.
function deleteExternalTask(task) {
  if (task.source === 'goal') {
    const data = readStore(GOALS_STORE_KEY);
    const goal = (data.goals || []).find(item => String(item.id) === task.goalId);
    if (!goal?.tasks?.some(entry => entry.id === task.id)) return false;
    goal.tasks = goal.tasks.filter(entry => entry.id !== task.id);
    goal.updatedAt = new Date().toISOString();
    appStorage.setItem(GOALS_STORE_KEY, JSON.stringify(data));
    return true;
  }
  const data = readStore(TODOS_STORE_KEY);
  if (!(data.tasks || []).some(entry => entry.id === task.id)) return false;
  data.tasks = data.tasks.filter(entry => entry.id !== task.id);
  appStorage.setItem(TODOS_STORE_KEY, JSON.stringify(data));
  return true;
}

// The app the task came from, opened in the shell (the kanban runs inside it).
function openExternalTaskSource(task) {
  const hash = task.source === 'goal' ? '#goals' : '#task';
  try {
    window.parent.location.hash = hash;
  } catch {
    window.location.hash = hash;
  }
}

function createExternalTaskElement(task, onToggle) {
  const el = document.createElement('div');
  el.className = `ext-task${task.done ? ' is-done' : ''}`;
  el.dataset.source = task.source;
  el.dataset.taskId = task.id;
  el.dataset.goalId = task.goalId || '';
  const kind = task.source === 'goal' ? 'Goal' : 'Task';
  const dueLabel = /^\d{4}-\d{2}-\d{2}$/.test(task.due || '') ? task.due : '';
  el.innerHTML = `
    <label class="ext-task-check">
      <input type="checkbox" ${task.done ? 'checked' : ''} aria-label="${escapeHtml(task.done ? 'Mark as not done' : 'Mark as done')}">
    </label>
    <button type="button" class="ext-task-body" title="Open in ${escapeHtml(kind)}">
      <span class="ext-task-title">${escapeHtml(task.title)}</span>
      <span class="ext-task-origin">${escapeHtml(kind)} · ${escapeHtml(task.origin)}</span>
    </button>
    ${dueLabel ? `<span class="ext-task-due" title="Due ${escapeHtml(dueLabel)}">${escapeHtml(dueLabel)}</span>` : ''}
  `;
  el.querySelector('input').addEventListener('change', event => onToggle(task, event.target.checked));
  el.querySelector('.ext-task-body').addEventListener('click', () => openExternalTaskSource(task));
  return el;
}
