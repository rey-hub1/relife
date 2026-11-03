// Card drag & drop handlers with visual placeholder, autoscroll & touch support

let cardPlaceholder = null;

function getCardPlaceholder(height) {
  if (!cardPlaceholder) {
    cardPlaceholder = document.createElement('div');
    cardPlaceholder.className = 'card-placeholder';
    cardPlaceholder.setAttribute('aria-hidden', 'true');
  }
  if (height) {
    cardPlaceholder.style.height = `${Math.max(44, Math.round(height))}px`;
  }
  return cardPlaceholder;
}

function removeCardPlaceholder() {
  if (cardPlaceholder && cardPlaceholder.parentElement) {
    cardPlaceholder.remove();
  }
}

function getDragAfterCard(container, y) {
  const cards = [...container.querySelectorAll('.card:not(.dragging)')];
  let closestCard = null;
  let closestOffset = Number.NEGATIVE_INFINITY;

  for (const card of cards) {
    const box = card.getBoundingClientRect();
    const offset = y - (box.top + box.height / 2);
    // offset < 0 means cursor is above card's vertical midpoint
    if (offset < 0 && offset > closestOffset) {
      closestOffset = offset;
      closestCard = card;
    }
  }

  return closestCard;
}

function handleDragStart(e) {
  // If clicking on interactive elements inside card, don't drag
  if (e.target.closest('button, summary, .card-menu, .inline-edit-input, input, select, textarea, a')) {
    e.preventDefault();
    return;
  }

  const cardEl = e.target.closest('.card');
  if (!cardEl) return;

  const colEl = cardEl.closest('.column');
  const rect = cardEl.getBoundingClientRect();

  state.dragging.card = cardEl;
  state.dragging.fromColumn = colEl ? colEl.dataset.columnId : null;
  state.dragging.fromBoard = cardEl.dataset.boardId || state.activeBoardId;
  state.dragging.height = rect.height;

  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/x-card-id', cardEl.dataset.cardId);
  try {
    e.dataTransfer.setData('text/plain', cardEl.dataset.cardId);
  } catch (_) {}

  // Stop propagation so column doesn't pick up drag
  e.stopPropagation();

  // Insert placeholder right where card is
  const placeholder = getCardPlaceholder(rect.height);
  if (cardEl.parentElement) {
    cardEl.parentElement.insertBefore(placeholder, cardEl);
  }

  // Delay adding .dragging so native drag snapshot is un-dimmed
  requestAnimationFrame(() => {
    if (state.dragging.card) {
      cardEl.classList.add('dragging');
      document.body.classList.add('is-card-dragging');
    }
  });
}

function handleCardContainerDragOver(e) {
  // If column is being dragged, delegate to column drag handler
  if (typeof columnDragState !== 'undefined' && columnDragState.draggingColumnId) {
    if (typeof handleColumnDragOver === 'function') {
      handleColumnDragOver(e);
    }
    return;
  }

  // Check what types are present
  if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.indexOf('text/x-card-id') === -1 && !state.dragging.card) {
    return;
  }

  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';

  const colEl = e.target.closest('.column');
  const cardsContainer = colEl ? colEl.querySelector('.column-cards') : e.target.closest('.column-cards');

  if (typeof updateAutoScroll === 'function') {
    updateAutoScroll(e.clientX, e.clientY, cardsContainer);
  }

  if (!cardsContainer || !colEl) return;

  // Active column highlight
  document.querySelectorAll('.column.column-drop-active').forEach(c => {
    if (c !== colEl) c.classList.remove('column-drop-active');
  });
  colEl.classList.add('column-drop-active');

  const placeholder = getCardPlaceholder(state.dragging.height || 48);

  // Check all-projects valid drop
  if (state.allProjects) {
    const cardId = state.dragging.card?.dataset.cardId;
    const board = getBoard(state.dragging.card?.dataset.boardId) ||
      state.boards.find(item => item.columns.some(column => column.cards.some(card => card.id === cardId)));
    const targetKey = colEl.dataset.columnKey;
    const hasCol = board && board.columns.some(c => columnKey(c.name) === targetKey);
    placeholder.classList.toggle('invalid-drop', !hasCol);
  } else {
    placeholder.classList.remove('invalid-drop');
  }

  // Position placeholder smoothly
  const afterCard = getDragAfterCard(cardsContainer, e.clientY);
  if (afterCard) {
    if (placeholder.nextElementSibling !== afterCard) {
      cardsContainer.insertBefore(placeholder, afterCard);
    }
  } else {
    if (cardsContainer.lastElementChild !== placeholder) {
      cardsContainer.appendChild(placeholder);
    }
  }
}

function handleCardContainerDragLeave(e) {
  const container = $('columnsContainer');
  if (container && (!e.relatedTarget || !container.contains(e.relatedTarget))) {
    document.querySelectorAll('.column.column-drop-active').forEach(c => c.classList.remove('column-drop-active'));
  }
}

function handleCardContainerDrop(e) {
  // If column is being dragged, delegate to column handler
  if (typeof columnDragState !== 'undefined' && columnDragState.draggingColumnId) {
    if (typeof handleColumnDrop === 'function') {
      handleColumnDrop(e);
    }
    return;
  }

  const cardId = e.dataTransfer?.getData('text/x-card-id') || state.dragging.card?.dataset.cardId;
  if (!cardId) {
    cleanupCardDrag();
    return;
  }

  e.preventDefault();
  if (typeof stopAutoScroll === 'function') {
    stopAutoScroll();
  }

  const placeholder = cardPlaceholder;
  const targetColEl = placeholder?.closest('.column') || e.target.closest('.column');

  if (!targetColEl) {
    cleanupCardDrag();
    return;
  }

  // Next sibling before which card is inserted
  let beforeCardId = null;
  if (placeholder && placeholder.parentElement) {
    let nextEl = placeholder.nextElementSibling;
    while (nextEl && (nextEl.classList.contains('dragging') || !nextEl.classList.contains('card'))) {
      nextEl = nextEl.nextElementSibling;
    }
    if (nextEl && nextEl.classList.contains('card') && !nextEl.classList.contains('dragging')) {
      beforeCardId = nextEl.dataset.cardId;
    }
  }

  if (state.allProjects) {
    handleAllProjectsDrop(e, cardId, beforeCardId);
    cleanupCardDrag();
    return;
  }

  const targetColId = targetColEl.dataset.columnId;
  const board = getActiveBoard();
  if (!board) {
    cleanupCardDrag();
    return;
  }

  const toCol = board.columns.find(c => c.id === targetColId);
  if (!toCol) {
    cleanupCardDrag();
    return;
  }

  // Find source column
  let fromCol = null;
  for (const col of board.columns) {
    if (col.cards.some(c => c.id === cardId)) {
      fromCol = col;
      break;
    }
  }
  if (!fromCol) {
    cleanupCardDrag();
    return;
  }

  const fromIndex = fromCol.cards.findIndex(c => c.id === cardId);
  if (fromIndex === -1) {
    cleanupCardDrag();
    return;
  }

  const [moved] = fromCol.cards.splice(fromIndex, 1);

  if (beforeCardId && beforeCardId !== cardId) {
    const insertAt = toCol.cards.findIndex(c => c.id === beforeCardId);
    if (insertAt === -1) {
      toCol.cards.push(moved);
    } else {
      toCol.cards.splice(insertAt, 0, moved);
    }
  } else {
    toCol.cards.push(moved);
  }

  cleanupCardDrag();
  saveState();
  render();
  showToast('Card moved', 'success');
}

function cleanupCardDrag() {
  removeCardPlaceholder();
  document.querySelectorAll('.column.column-drop-active').forEach(c => c.classList.remove('column-drop-active'));
  document.querySelectorAll('.column-cards.drag-over').forEach(c => c.classList.remove('drag-over'));
  document.body.classList.remove('is-card-dragging');

  if (state.dragging.card) {
    state.dragging.card.classList.remove('dragging');
  }
  state.dragging = { card: null, fromColumn: null, fromBoard: null, height: 0 };
  if (typeof stopAutoScroll === 'function') {
    stopAutoScroll();
  }
}

function handleDragEnd(e) {
  cleanupCardDrag();
}

// Mobile / Touch Drag Support
let touchDragState = {
  active: false,
  cardEl: null,
  cardId: null,
  ghostEl: null,
  timer: null,
  startX: 0,
  startY: 0,
  offsetX: 0,
  offsetY: 0
};

function setupCardTouch(cardEl) {
  cardEl.addEventListener('touchstart', onCardTouchStart, { passive: false });
  cardEl.addEventListener('touchmove', onCardTouchMove, { passive: false });
  cardEl.addEventListener('touchend', onCardTouchEnd);
  cardEl.addEventListener('touchcancel', onCardTouchCancel);
}

function onCardTouchStart(e) {
  // If interactive child element, don't drag
  if (e.target.closest('button, summary, .card-menu, .inline-edit-input, input, select, textarea, a')) {
    return;
  }
  if (e.touches.length !== 1) return;

  const touch = e.touches[0];
  const cardEl = e.currentTarget;
  const rect = cardEl.getBoundingClientRect();

  touchDragState.cardEl = cardEl;
  touchDragState.cardId = cardEl.dataset.cardId;
  touchDragState.startX = touch.clientX;
  touchDragState.startY = touch.clientY;
  touchDragState.offsetX = touch.clientX - rect.left;
  touchDragState.offsetY = touch.clientY - rect.top;
  touchDragState.active = false;

  clearTimeout(touchDragState.timer);
  touchDragState.timer = setTimeout(() => {
    touchDragState.active = true;

    if (navigator.vibrate) {
      try { navigator.vibrate(20); } catch (_) {}
    }

    state.dragging.card = cardEl;
    state.dragging.fromColumn = cardEl.closest('.column')?.dataset.columnId || null;
    state.dragging.fromBoard = cardEl.dataset.boardId || state.activeBoardId;
    state.dragging.height = rect.height;

    // Create floating ghost
    const ghost = cardEl.cloneNode(true);
    ghost.classList.add('card-touch-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.left = `${touch.clientX - touchDragState.offsetX}px`;
    ghost.style.top = `${touch.clientY - touchDragState.offsetY}px`;
    document.body.appendChild(ghost);
    touchDragState.ghostEl = ghost;

    cardEl.classList.add('dragging');
    document.body.classList.add('is-card-dragging');

    // Insert placeholder
    const placeholder = getCardPlaceholder(rect.height);
    if (cardEl.parentElement) {
      cardEl.parentElement.insertBefore(placeholder, cardEl);
    }
  }, 220);
}

function onCardTouchMove(e) {
  if (!touchDragState.cardEl) return;
  const touch = e.touches[0];
  if (!touch) return;

  if (!touchDragState.active) {
    // If moved > 8px before timer fired, user is scrolling
    const dx = touch.clientX - touchDragState.startX;
    const dy = touch.clientY - touchDragState.startY;
    if (dx * dx + dy * dy > 64) {
      clearTimeout(touchDragState.timer);
      touchDragState.cardEl = null;
    }
    return;
  }

  // Active touch drag: prevent native scroll
  e.preventDefault();

  if (touchDragState.ghostEl) {
    touchDragState.ghostEl.style.left = `${touch.clientX - touchDragState.offsetX}px`;
    touchDragState.ghostEl.style.top = `${touch.clientY - touchDragState.offsetY}px`;
  }

  // Find target element underneath ghost
  const ghost = touchDragState.ghostEl;
  if (ghost) ghost.style.display = 'none';
  const targetElem = document.elementFromPoint(touch.clientX, touch.clientY);
  if (ghost) ghost.style.display = '';

  const colEl = targetElem?.closest('.column');
  const cardsContainer = colEl ? colEl.querySelector('.column-cards') : targetElem?.closest('.column-cards');

  if (typeof updateAutoScroll === 'function') {
    updateAutoScroll(touch.clientX, touch.clientY, cardsContainer);
  }

  if (!cardsContainer || !colEl) return;

  document.querySelectorAll('.column.column-drop-active').forEach(c => {
    if (c !== colEl) c.classList.remove('column-drop-active');
  });
  colEl.classList.add('column-drop-active');

  const placeholder = getCardPlaceholder(state.dragging.height || 48);

  if (state.allProjects) {
    const cardId = touchDragState.cardId;
    const board = getBoard(state.dragging.card?.dataset.boardId) ||
      state.boards.find(item => item.columns.some(column => column.cards.some(card => card.id === cardId)));
    const targetKey = colEl.dataset.columnKey;
    const hasCol = board && board.columns.some(c => columnKey(c.name) === targetKey);
    placeholder.classList.toggle('invalid-drop', !hasCol);
  } else {
    placeholder.classList.remove('invalid-drop');
  }

  const afterCard = getDragAfterCard(cardsContainer, touch.clientY);
  if (afterCard) {
    if (placeholder.nextElementSibling !== afterCard) {
      cardsContainer.insertBefore(placeholder, afterCard);
    }
  } else {
    if (cardsContainer.lastElementChild !== placeholder) {
      cardsContainer.appendChild(placeholder);
    }
  }
}

function onCardTouchEnd(e) {
  clearTimeout(touchDragState.timer);
  if (!touchDragState.active) {
    touchDragState.cardEl = null;
    return;
  }

  e.preventDefault();
  const cardId = touchDragState.cardId;

  if (touchDragState.ghostEl) {
    touchDragState.ghostEl.remove();
    touchDragState.ghostEl = null;
  }
  touchDragState.active = false;
  touchDragState.cardEl = null;

  handleCardContainerDrop({
    preventDefault: () => {},
    stopPropagation: () => {},
    target: cardPlaceholder?.parentElement || document.body,
    dataTransfer: {
      getData: () => cardId
    }
  });
}

function onCardTouchCancel(e) {
  clearTimeout(touchDragState.timer);
  if (touchDragState.ghostEl) {
    touchDragState.ghostEl.remove();
    touchDragState.ghostEl = null;
  }
  touchDragState.active = false;
  touchDragState.cardEl = null;
  cleanupCardDrag();
}
