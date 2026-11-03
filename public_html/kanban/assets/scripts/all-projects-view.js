// All-projects view: every project's lists merged by name, so the same stage
// (Backlog, To Do, In Progress, …) shows tasks from all boards side by side.
function columnKey(name) {
  return String(name || '').trim().toLowerCase();
}

function getAllProjectsColumns() {
  const merged = new Map();
  state.boards.forEach(board => board.columns.forEach(column => {
    const key = columnKey(column.name);
    if (!merged.has(key)) merged.set(key, {key, name: column.name.trim() || 'Untitled', entries: []});
    column.cards.forEach((card, cardIndex) => { if (kanbanMatches(card, board)) merged.get(key).entries.push({board, column, card, cardIndex}); });
  }));
  // Goal and Task items join the stage they belong to: open ones in To Do, finished ones in Done.
  const external = getExternalTasks().sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title));
  if (external.length) {
    ['to do', 'done'].forEach(key => {
      if (!merged.has(key)) merged.set(key, {key, name: key === 'done' ? 'Done' : 'To Do', entries: []});
    });
    external.forEach(task => { if (kanbanMatches(task)) merged.get(task.done ? 'done' : 'to do').entries.push({external: task}); });
  }
  return [...merged.values()];
}

function renderAllProjectsContent() {
  const container = $('columnsContainer');
  const columns = getAllProjectsColumns();

  $('boardMain').dataset.background = 'default';
  $('boardHeading').textContent = 'All projects';
  $('boardDescription').textContent = 'Every project. Every next step. One place to move things forward.';
  $('boardDescription').hidden = false;
  container.innerHTML = '';

  if (!columns.length) {
    container.innerHTML = '<div class="empty-board"><h3>No lists</h3><p>Add lists to a project to see its tasks here</p></div>';
    return;
  }

  columns.forEach(group => {
    const colEl = document.createElement('div');
    colEl.className = 'column all-projects-column';
    colEl.dataset.columnKey = group.key;
    colEl.dataset.stage = kanbanStage(group.name);
    colEl.innerHTML = `
      <div class="column-header">
        <div class="column-title-wrap">
          <span class="column-title">${escapeHtml(group.name)}</span>
          <span class="column-count">${group.entries.length}</span>
        </div>
      </div>
      <div class="column-cards"></div>
    `;
    const cardsContainer = colEl.querySelector('.column-cards');
    group.entries.forEach(entry => {
      if (entry.external) cardsContainer.appendChild(createExternalTaskElement(entry.external, changeExternalTask));
      else cardsContainer.appendChild(createCardElement(entry.board, entry.column, entry.card, entry.cardIndex, true));
    });
    if (!group.entries.length) cardsContainer.appendChild(kanbanEmptyColumn(!!(kanbanFilters.query || kanbanFilters.priority)));
    const add = document.createElement('button'); add.type = 'button'; add.className = 'add-card-btn'; add.textContent = '+ Add card'; add.setAttribute('aria-label', `Add card to ${group.name}`);
    add.addEventListener('click', () => { const active = getActiveBoard(); const board = (active?.columns.some(column => columnKey(column.name) === group.key) ? active : state.boards.find(board => board.columns.some(column => columnKey(column.name) === group.key))) || active || state.boards[0]; const column = board?.columns.find(column => columnKey(column.name) === group.key); openQuickCard(board?.id, column?.id); });
    const footer = document.createElement('div'); footer.className = 'column-footer'; footer.append(add); colEl.append(footer);
    container.appendChild(colEl);
  });
}

// Ticking a Goal or Task item writes its done state back to the app it came from, then redraws.
function changeExternalTask(task, done) {
  if (!setExternalTaskDone(task, done)) showToast('That task no longer exists', 'error');
  render();
}

// Moves a dropped card to the list with the same name in the card's own project.
function handleAllProjectsDrop(e, cardId, targetBeforeCardId) {
  const placeholder = typeof getCardPlaceholder === 'function' ? getCardPlaceholder() : null;
  const targetColEl = placeholder?.closest('.all-projects-column') || e.target?.closest?.('.all-projects-column');
  if (!targetColEl) return;
  const board = getBoard(state.dragging.card?.dataset.boardId) ||
    state.boards.find(item => item.columns.some(column => column.cards.some(card => card.id === cardId)));
  if (!board) return;

  const fromCol = board.columns.find(column => column.cards.some(card => card.id === cardId));
  const toCol = board.columns.find(column => columnKey(column.name) === targetColEl.dataset.columnKey);
  if (!fromCol) return;
  if (!toCol) {
    showToast(`${board.name} has no "${targetColEl.querySelector('.column-title').textContent}" list`, 'error');
    return;
  }

  let beforeCardId = targetBeforeCardId;
  if (!beforeCardId && placeholder && placeholder.parentElement) {
    let sibling = placeholder.nextElementSibling;
    while (sibling) {
      if (sibling.classList.contains('card') && sibling.dataset.boardId === board.id && sibling.dataset.cardId !== cardId) {
        beforeCardId = sibling.dataset.cardId;
        break;
      }
      sibling = sibling.nextElementSibling;
    }
  }
  if (!beforeCardId) {
    const cardUnder = e.target?.closest ? e.target.closest('.card') : null;
    if (cardUnder && cardUnder.dataset.boardId === board.id) {
      beforeCardId = cardUnder.dataset.cardId;
    }
  }

  const fromIndex = fromCol.cards.findIndex(card => card.id === cardId);
  if (fromIndex === -1) return;
  const [moved] = fromCol.cards.splice(fromIndex, 1);
  const insertAt = beforeCardId && beforeCardId !== cardId ? toCol.cards.findIndex(card => card.id === beforeCardId) : -1;
  if (insertAt === -1) toCol.cards.push(moved);
  else toCol.cards.splice(insertAt, 0, moved);

  saveState();
  render();
  showToast('Card moved', 'success');
}
