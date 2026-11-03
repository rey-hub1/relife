// View controls are temporary; filtering never changes saved card data or ordering.
const kanbanFilters = {query: '', priority: ''};
function kanbanStage(name) {
  const value = String(name || '').trim().toLowerCase();
  if (['done', 'completed', 'selesai'].includes(value)) return 'done';
  if (value.includes('progress')) return 'progress';
  if (value.includes('review')) return 'review';
  if (value.includes('backlog')) return 'backlog';
  return 'todo';
}
function kanbanMatches(card, board = null) {
  if (kanbanFilters.priority && (card.priority || 'medium') !== kanbanFilters.priority) return false;
  const labels = (card.labelIds || []).map(id => board?.labelDefs?.find(label => label.id === id)?.name || '');
  const content = [card.title, card.description, board?.name, card.origin, ...labels].filter(Boolean).join(' ').toLocaleLowerCase();
  return content.includes(kanbanFilters.query.trim().toLocaleLowerCase());
}
function kanbanEmptyColumn(filtered = false) {
  const empty = document.createElement('div');
  empty.className = 'column-empty';
  const title = document.createElement('strong'); title.textContent = filtered ? 'No matches here' : 'A little room to move';
  const hint = document.createElement('span'); hint.textContent = filtered ? 'Try another search or clear your filters.' : 'Add a card, or move one into this list.';
  empty.append(title, hint); return empty;
}
function updateKanbanOverview() {
  const boards = state.allProjects ? state.boards : [getActiveBoard()].filter(Boolean);
  let total = 0, shown = 0, done = 0;
  for (const board of boards) for (const column of board.columns) for (const card of column.cards) {
    total++; if (kanbanMatches(card, board)) shown++;
    if (card.completed || kanbanStage(column.name) === 'done') done++;
  }
  if (state.allProjects) for (const task of getExternalTasks()) { total++; if (kanbanMatches(task)) shown++; if (task.done) done++; }
  const filtered = !!(kanbanFilters.query.trim() || kanbanFilters.priority);
  $('boardSummary').textContent = filtered ? `${shown} of ${total} cards` : `${total} ${total === 1 ? 'card' : 'cards'} across ${boards.length} ${boards.length === 1 ? 'project' : 'projects'}`;
  $('clearKanbanFilters').hidden = !filtered;
  $('kanbanProgressLabel').textContent = `${done}/${total} complete`;
  $('kanbanProgress').value = total ? done / total : 0;
  $('kanbanProgress').setAttribute('aria-label', `${done} of ${total} cards complete`);
}
function renderQuickCardLists(preferred = '') {
  const board = getBoard($('quickCardProject').value);
  const select = $('quickCardList'); select.replaceChildren();
  for (const column of board?.columns || []) {
    const option = document.createElement('option'); option.value = column.id; option.textContent = column.name; select.append(option);
  }
  const initial = board?.columns.find(column => column.id === preferred) || board?.columns.find(column => kanbanStage(column.name) === 'todo') || board?.columns[0];
  if (initial) select.value = initial.id;
  $('saveQuickCard').disabled = !initial;
  $('quickCardError').textContent = initial ? '' : 'Add a list to this project before creating a card.';
  $('quickCardError').hidden = !!initial;
}
function openQuickCard(boardId = null, columnId = null) {
  if (!state.boards.length) { openBoardModal(); return; }
  $('quickCardForm').reset();
  $('quickCardProject').replaceChildren(...state.boards.map(board => {
    const option = document.createElement('option'); option.value = board.id; option.textContent = board.name; return option;
  }));
  const board = getBoard(boardId || state.activeBoardId) || state.boards[0];
  $('quickCardProject').value = board.id;
  renderQuickCardLists(columnId);
  $('quickCardModal').showModal(); $('quickCardTitle').focus();
}
function saveQuickCard(event) {
  event.preventDefault();
  const board = getBoard($('quickCardProject').value);
  const column = board?.columns.find(column => column.id === $('quickCardList').value);
  const title = $('quickCardTitle').value.trim();
  if (!board || !column || !title) {
    $('quickCardError').textContent = 'Choose a project, list, and card title.'; $('quickCardError').hidden = false; return;
  }
  column.cards.push({id:crypto.randomUUID(), title, description:$('quickCardDescription').value.trim(), priority:$('quickCardPriority').value, labelIds:[], dueDate:'', checklist:[], createdAt:Date.now()});
  state.activeBoardId = board.id;
  kanbanFilters.query = ''; kanbanFilters.priority = '';
  $('kanbanSearch').value = ''; $('kanbanPriorityFilter').value = '';
  saveState(); $('quickCardModal').close(); render(); showToast(`Card added to ${board.name}`, 'success');
}
function setupKanbanWorkspace() {
  document.addEventListener('toggle', event => {
    if (!event.target.matches('.card-menu')) return;
    const menu = event.target.querySelector('.card-actions-menu');
    if (!event.target.open) { if (menu.matches(':popover-open')) menu.hidePopover(); return; }
    menu.showPopover();
    const rect = event.target.querySelector('summary').getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${rect.bottom + menu.offsetHeight + 8 > window.innerHeight ? Math.max(8, rect.top - menu.offsetHeight - 6) : rect.bottom + 6}px`;
  }, true);
  const closeCardMenus = () => document.querySelectorAll('.card-menu[open]').forEach(menu => { menu.open = false; });
  window.addEventListener('resize', closeCardMenus);
  $('newCardBtn').addEventListener('click', () => openQuickCard());
  $('quickCardProject').addEventListener('change', () => renderQuickCardLists());
  $('quickCardForm').addEventListener('submit', saveQuickCard);
  ['closeQuickCard', 'cancelQuickCard'].forEach(id => $(id).addEventListener('click', () => $('quickCardModal').close()));
  $('quickCardModal').addEventListener('click', event => { if (event.target === $('quickCardModal')) $('quickCardModal').close(); });
  $('kanbanSearch').addEventListener('input', event => { kanbanFilters.query = event.target.value; renderBoardContent(); updateKanbanOverview(); });
  $('kanbanPriorityFilter').addEventListener('change', event => { kanbanFilters.priority = event.target.value; render(); });
  $('clearKanbanFilters').addEventListener('click', () => { kanbanFilters.query = ''; kanbanFilters.priority = ''; $('kanbanSearch').value = ''; $('kanbanPriorityFilter').value = ''; render(); $('kanbanSearch').focus(); });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.target.closest('input, textarea, select, [contenteditable="true"]') && !document.querySelector('dialog[open]')) { event.preventDefault(); $('kanbanSearch').focus(); }
  });
}
