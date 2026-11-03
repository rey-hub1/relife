// Column drag & drop handlers with visual placeholder, autoscroll & midpoint positioning
let columnDragState = {
  draggingColumnId: null,
  draggedEl: null,
  placeholder: null
};

// Autoscroll engine shared across card & column drag
let autoScrollRaf = null;
let autoScrollState = {
  hSpeed: 0,
  vSpeed: 0,
  scrollContainer: null,
  cardsContainer: null
};

function updateAutoScroll(pointerX, pointerY, cardsContainer) {
  const hContainer = $('columnsContainer');
  if (!hContainer) return;

  const hRect = hContainer.getBoundingClientRect();
  const edgeThresholdH = 70;
  const maxSpeedH = 18;

  let hSpeed = 0;
  if (pointerX < hRect.left + edgeThresholdH && pointerX >= hRect.left - 20) {
    const ratio = 1 - Math.max(0, pointerX - hRect.left) / edgeThresholdH;
    hSpeed = -Math.round(ratio * maxSpeedH);
  } else if (pointerX > hRect.right - edgeThresholdH && pointerX <= hRect.right + 20) {
    const ratio = 1 - Math.max(0, hRect.right - pointerX) / edgeThresholdH;
    hSpeed = Math.round(ratio * maxSpeedH);
  }

  let vSpeed = 0;
  const vContainer = cardsContainer || (document.elementFromPoint(pointerX, pointerY)?.closest('.column-cards'));
  if (vContainer) {
    const vRect = vContainer.getBoundingClientRect();
    const edgeThresholdV = 50;
    const maxSpeedV = 14;

    if (pointerY < vRect.top + edgeThresholdV && pointerY >= vRect.top - 10) {
      const ratio = 1 - Math.max(0, pointerY - vRect.top) / edgeThresholdV;
      vSpeed = -Math.round(ratio * maxSpeedV);
    } else if (pointerY > vRect.bottom - edgeThresholdV && pointerY <= vRect.bottom + 10) {
      const ratio = 1 - Math.max(0, vRect.bottom - pointerY) / edgeThresholdV;
      vSpeed = Math.round(ratio * maxSpeedV);
    }
  }

  autoScrollState.hSpeed = hSpeed;
  autoScrollState.vSpeed = vSpeed;
  autoScrollState.scrollContainer = hContainer;
  autoScrollState.cardsContainer = vContainer;

  if ((hSpeed !== 0 || vSpeed !== 0) && !autoScrollRaf) {
    autoScrollLoop();
  } else if (hSpeed === 0 && vSpeed === 0 && autoScrollRaf) {
    cancelAnimationFrame(autoScrollRaf);
    autoScrollRaf = null;
  }
}

function autoScrollLoop() {
  if (autoScrollState.hSpeed !== 0 && autoScrollState.scrollContainer) {
    autoScrollState.scrollContainer.scrollLeft += autoScrollState.hSpeed;
  }
  if (autoScrollState.vSpeed !== 0 && autoScrollState.cardsContainer) {
    autoScrollState.cardsContainer.scrollTop += autoScrollState.vSpeed;
  }

  if (autoScrollState.hSpeed !== 0 || autoScrollState.vSpeed !== 0) {
    autoScrollRaf = requestAnimationFrame(autoScrollLoop);
  } else {
    autoScrollRaf = null;
  }
}

function stopAutoScroll() {
  if (autoScrollRaf) {
    cancelAnimationFrame(autoScrollRaf);
    autoScrollRaf = null;
  }
  autoScrollState.hSpeed = 0;
  autoScrollState.vSpeed = 0;
  autoScrollState.scrollContainer = null;
  autoScrollState.cardsContainer = null;
}

function getColumnPlaceholder(height) {
  if (!columnDragState.placeholder) {
    const el = document.createElement('div');
    el.className = 'column-placeholder';
    el.setAttribute('aria-hidden', 'true');
    columnDragState.placeholder = el;
  }
  if (height) {
    columnDragState.placeholder.style.height = `${height}px`;
  }
  return columnDragState.placeholder;
}

function removeColumnPlaceholder() {
  if (columnDragState.placeholder && columnDragState.placeholder.parentElement) {
    columnDragState.placeholder.remove();
  }
}

function handleColumnDragStart(e) {
  // If a card inside this column is the actual drag target, let the card handle it
  if (e.target.closest('.card')) {
    e.stopPropagation();
    return;
  }

  // Prevent drag if interacting with buttons, menus, inputs
  if (e.target.closest('button, input, select, textarea, .column-menu, .inline-edit-input, .add-card-btn')) {
    e.preventDefault();
    return;
  }

  // Column drag should only initiate from header
  if (!e.target.closest('.column-header')) {
    e.preventDefault();
    return;
  }

  const colEl = e.currentTarget;
  if (!colEl || !colEl.classList.contains('column')) return;

  columnDragState.draggingColumnId = colEl.dataset.columnId;
  columnDragState.draggedEl = colEl;

  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/x-column-id', colEl.dataset.columnId);

  const rect = colEl.getBoundingClientRect();
  const placeholder = getColumnPlaceholder(rect.height);
  if (colEl.parentElement) {
    colEl.parentElement.insertBefore(placeholder, colEl);
  }

  requestAnimationFrame(() => {
    colEl.classList.add('column-dragging');
    document.body.classList.add('is-column-dragging');
  });
}

function handleColumnDragOver(e) {
  if (!columnDragState.draggingColumnId) return;

  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';

  updateAutoScroll(e.clientX, e.clientY);

  const container = $('columnsContainer');
  if (!container) return;

  const columns = [...container.querySelectorAll('.column:not(.column-dragging):not(.add-column-card)')];
  let afterColumn = null;

  for (const col of columns) {
    const box = col.getBoundingClientRect();
    const midX = box.left + box.width / 2;
    if (e.clientX < midX) {
      afterColumn = col;
      break;
    }
  }

  const placeholder = getColumnPlaceholder();
  if (afterColumn) {
    if (placeholder.nextElementSibling !== afterColumn) {
      container.insertBefore(placeholder, afterColumn);
    }
  } else {
    const addColCard = container.querySelector('.add-column-card');
    if (addColCard) {
      if (placeholder.nextElementSibling !== addColCard) {
        container.insertBefore(placeholder, addColCard);
      }
    } else if (container.lastElementChild !== placeholder) {
      container.appendChild(placeholder);
    }
  }
}

function handleColumnDrop(e) {
  if (!columnDragState.draggingColumnId) return;

  e.preventDefault();
  e.stopPropagation();

  stopAutoScroll();

  const placeholder = columnDragState.placeholder;
  let beforeColId = null;

  if (placeholder && placeholder.parentElement) {
    let nextCol = placeholder.nextElementSibling;
    while (nextCol && (nextCol.classList.contains('column-dragging') || !nextCol.classList.contains('column'))) {
      if (nextCol.classList.contains('add-column-card')) break;
      nextCol = nextCol.nextElementSibling;
    }
    if (nextCol && nextCol.classList.contains('column') && !nextCol.classList.contains('column-dragging')) {
      beforeColId = nextCol.dataset.columnId;
    }
  }

  const fromId = columnDragState.draggingColumnId;
  const board = getActiveBoard();

  if (board && fromId) {
    const fromIndex = board.columns.findIndex(c => c.id === fromId);
    if (fromIndex !== -1) {
      const [movedCol] = board.columns.splice(fromIndex, 1);
      if (beforeColId) {
        const insertAt = board.columns.findIndex(c => c.id === beforeColId);
        if (insertAt === -1) {
          board.columns.push(movedCol);
        } else {
          board.columns.splice(insertAt, 0, movedCol);
        }
      } else {
        board.columns.push(movedCol);
      }

      saveState();
      render();
      showToast('Column moved', 'success');
    }
  }

  cleanupColumnDrag();
}

function cleanupColumnDrag() {
  removeColumnPlaceholder();
  if (columnDragState.draggedEl) {
    columnDragState.draggedEl.classList.remove('column-dragging');
  }
  document.querySelectorAll('.column').forEach(c => {
    c.classList.remove('column-dragging', 'column-drop-target');
  });
  document.body.classList.remove('is-column-dragging');
  columnDragState.draggingColumnId = null;
  columnDragState.draggedEl = null;
  stopAutoScroll();
}

function handleColumnDragEnd(e) {
  cleanupColumnDrag();
}

function handleColumnDragEnter(e) {}
function handleColumnDragLeave(e) {}
function handleColumnDropOnColumn(e) {
  handleColumnDrop(e);
}
