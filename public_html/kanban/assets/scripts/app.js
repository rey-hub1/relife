document.addEventListener('DOMContentLoaded', async () => {
  await window.appStorageReady;
  loadState();
  // Every visit opens on the main view (All projects); board tabs still switch within the visit.
  state.allProjects = true;
  applyTheme();
  setupEventListeners();
  setupKanbanWorkspace();
  render();
  // Goal and Task items change in other apps; redraw the main view when this tab comes back.
  const refreshMainView = () => { if (state.allProjects && !document.querySelector('dialog[open], .card-menu[open], .inline-edit-input')) render(); };
  window.addEventListener('focus', refreshMainView);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshMainView(); });
  const link = new URLSearchParams(location.search);
  const linkedBoard = getBoard(link.get('board'));
  if (linkedBoard && link.get('card')) {
    const linkedColumn = linkedBoard.columns.find(column => column.cards.some(card => card.id === link.get('card')));
    if (linkedColumn) {
      state.activeBoardId = linkedBoard.id;
      state.allProjects = false;
      saveState(); render();
      openCardModal({boardId: linkedBoard.id, columnId: linkedColumn.id, cardId: link.get('card')});
    }
  }
  checkCardReminders();
  setInterval(checkCardReminders, 60000);
});
