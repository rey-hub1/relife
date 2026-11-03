// Right-click menu for tasks in the kanban: kanban cards, and Goal or Task items shown in All projects.
// It replaces the browser's menu on those items only. Deleting asks first, with the app dialog.
(() => {
  let menuEl = null;

  const closeMenu = () => {
    menuEl?.remove();
    menuEl = null;
  };

  const openMenu = (x, y, items) => {
    closeMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'context-menu';
    menuEl.setAttribute('role', 'menu');
    items.forEach(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `context-menu-item${item.danger ? ' danger' : ''}`;
      button.setAttribute('role', 'menuitem');
      button.textContent = item.label;
      button.addEventListener('click', () => {
        closeMenu();
        item.run();
      });
      menuEl.append(button);
    });
    document.body.append(menuEl);
    // Keep the menu inside the viewport.
    const left = Math.min(x, window.innerWidth - menuEl.offsetWidth - 8);
    const top = Math.min(y, window.innerHeight - menuEl.offsetHeight - 8);
    menuEl.style.left = `${Math.max(8, left)}px`;
    menuEl.style.top = `${Math.max(8, top)}px`;
    menuEl.querySelector('[role="menuitem"]')?.focus();
  };

  const confirmDelete = async title => {
    const dialog = window.appDialog || window.parent?.appDialog;
    const message = `“${title || 'Untitled'}” will be deleted. This cannot be undone.`;
    return dialog
      ? dialog.confirm({title: 'Delete task?', message, confirmLabel: 'Delete', tone: 'danger'})
      : confirm(message);
  };

  const deleteKanbanCard = async cardEl => {
    const board = getBoard(cardEl.dataset.boardId);
    const column = board?.columns.find(item => item.cards.some(card => card.id === cardEl.dataset.cardId));
    const card = column?.cards.find(item => item.id === cardEl.dataset.cardId);
    if (!card) {
      showToast('That task no longer exists', 'error');
      return;
    }
    if (!await confirmDelete(card.title)) return;
    column.cards = column.cards.filter(item => item.id !== card.id);
    saveState();
    render();
    showToast('Task deleted', 'success');
  };

  const deleteExternal = async cardEl => {
    const task = {
      source: cardEl.dataset.source,
      id: cardEl.dataset.taskId,
      goalId: cardEl.dataset.goalId,
    };
    const title = cardEl.querySelector('.ext-task-title')?.textContent;
    if (!await confirmDelete(title)) return;
    if (!deleteExternalTask(task)) {
      showToast('That task no longer exists', 'error');
      return;
    }
    render();
    showToast('Task deleted', 'success');
  };

  document.addEventListener('contextmenu', event => {
    const kanbanCard = event.target.closest?.('.card[data-card-id]');
    const external = event.target.closest?.('.ext-task');
    if (!kanbanCard && !external) {
      closeMenu();
      return;
    }
    event.preventDefault();
    if (external) {
      openMenu(event.clientX, event.clientY, [
        {label: 'Delete task', danger: true, run: () => deleteExternal(external)},
      ]);
      return;
    }
    openMenu(event.clientX, event.clientY, [
      {label: 'Delete task', danger: true, run: () => deleteKanbanCard(kanbanCard)},
    ]);
  });

  // Anything else closes the menu: a click elsewhere, Escape, scrolling, or resizing.
  document.addEventListener('mousedown', event => {
    if (menuEl && !menuEl.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (!menuEl) return;
    if (event.key === 'Escape') {
      closeMenu();
      return;
    }
    const items = [...menuEl.querySelectorAll('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    }
  });
  window.addEventListener('resize', closeMenu);
  window.addEventListener('scroll', closeMenu, true);
})();
