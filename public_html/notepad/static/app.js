// Notepad: a list of Notion pages and one page open for editing. Edits save to
// Notion as you type; there is no save button.
const $ = id => document.getElementById(id);

const escapeHtml = globalThis.lifeOsHtml.escapeHtml;

// Ignore code and link destinations when choosing the note's main writing direction.
function noteDirection(source) {
  const prose = source.replace(/```[\s\S]*?(?:```|$)/g, '')
    .replace(/`[^`]*`/g, '').replace(/\]\(https?:\/\/[^\s)]+\)/g, ']');
  const letters = prose.match(/\p{L}/gu) || [];
  const rtl = letters.filter(letter => /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(letter)).length;
  return rtl > letters.length / 2 ? 'rtl' : 'ltr';
}

function inline(value) {
  const tokens = [];
  const protect = html => `\u0000${tokens.push(html) - 1}\u0000`;
  return escapeHtml(value).replace(/\u0000/g, '')
    .replace(/`([^`]+)`/g, (_, code) => protect(`<code>${code}</code>`))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text, url) => protect(`<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)]);
}

function markdown(source) {
  if (!source.trim()) return '<p class="empty">Your rendered Markdown will appear here.</p>';
  const out = []; let list = ''; let code = false; let codeLines = [];
  const closeList = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^\s*```/.test(line)) { closeList(); if (code) { out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`); codeLines = []; } code = !code; continue; }
    if (code) { codeLines.push(line); continue; }
    if (!line.trim()) { closeList(); continue; }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) { closeList(); out.push('<hr>'); continue; }
    if (line.includes('|') && lines[index + 1] && cells(lines[index + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      closeList();
      const headers = cells(line), separators = cells(lines[++index]);
      const align = column => separators[column]?.startsWith(':') && separators[column]?.endsWith(':') ? 'center' : separators[column]?.endsWith(':') ? 'right' : separators[column]?.startsWith(':') ? 'left' : 'start';
      out.push(`<div class="md-table-wrap"><table><thead><tr>${headers.map((cell, column) => `<th dir="${noteDirection(cell)}" style="text-align:${align(column)}">${inline(cell)}</th>`).join('')}</tr></thead><tbody>`);
      while (lines[index + 1]?.trim() && lines[index + 1].includes('|')) {
        const row = cells(lines[++index]);
        out.push(`<tr>${headers.map((_, column) => `<td dir="${noteDirection(row[column] || '')}" style="text-align:${align(column)}">${inline(row[column] || '')}</td>`).join('')}</tr>`);
      }
      out.push('</tbody></table></div>');
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) { closeList(); const level = heading[1].length; out.push(`<h${level} dir="${noteDirection(heading[2])}">${inline(heading[2])}</h${level}>`); continue; }
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/), numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (bullet || numbered) {
      const next = bullet ? 'ul' : 'ol';
      if (list !== next) { closeList(); out.push(`<${next}>`); list = next; }
      const body = (bullet || numbered)[1], task = bullet && body.match(/^\[([ xX])\]\s*(.*)$/);
      out.push(task ? `<li class="md-task" dir="${noteDirection(task[2])}"><input type="checkbox" data-task-line="${index}" aria-label="${escapeHtml(task[2])}" ${task[1] !== ' ' ? 'checked' : ''}><span>${inline(task[2])}</span></li>` : `<li dir="${noteDirection(body)}">${inline(body)}</li>`);
      continue;
    }
    closeList(); const quote = line.match(/^>\s?(.*)$/); out.push(quote ? `<blockquote dir="${noteDirection(quote[1])}">${inline(quote[1])}</blockquote>` : `<p dir="${noteDirection(line)}">${inline(line)}</p>`);
  }
  closeList(); if (code) out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  return out.join('');
}


document.addEventListener('DOMContentLoaded', async () => {
  await window.appStorageReady;

  const app = $('app');
  const pageList = $('pageList');
  const listStatus = $('listStatus');
  const pageView = $('pageView');
  const emptyView = $('emptyView');
  const emptyText = $('emptyText');
  const titleInput = $('titleInput');
  const editor = $('editor');
  const preview = $('preview');
  const previewButton = $('previewButton');
  const formatBar = $('formatBar');
  const hiddenNote = $('hiddenNote');
  const saveStatus = $('saveStatus');
  const mainView = $('mainView');
  const mainLink = $('mainLink');
  const mainCount = $('mainCount');
  const mainStatus = $('mainStatus');
  const mainSpecialGroup = $('mainSpecialGroup');
  const mainSpecial = $('mainSpecial');
  const mainOtherGroup = $('mainOtherGroup');
  const mainOther = $('mainOther');
  const mainEmpty = $('mainEmpty');

  let pages = [];        // sidebar rows: {id, title}
  let activeId = null;   // the page open in the editor
  let unsaved = [];      // edits not sent yet, oldest first: {id, title?, body?}
  let saveTimer = 0;
  let retryTimer = 0;
  let failures = 0;
  let mainItems = [];    // Notes utama: {id, title, special, addedAt}
  let queue = Promise.resolve(); // sends run one at a time, in order

  const api = async (query, body) => {
    const options = {cache: 'no-store', redirect: 'error', headers: {Accept: 'application/json'}};
    if (body) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.headers['X-CSRF-Token'] = await appStorage.csrfToken();
      options.body = JSON.stringify(body);
      options.keepalive = true;
    }
    const response = await fetch(`/notepad-notion.php${query}`, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
      const error = new Error(payload?.error?.message || `Notion request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return payload.data;
  };

  const setSave = (state, text) => {
    saveStatus.dataset.state = state;
    saveStatus.textContent = text || {saved: 'Saved', saving: 'Saving…', error: 'Not saved. Retrying…'}[state];
  };

  const renderList = () => {
    pageList.innerHTML = pages.map(page => `
      <li><button type="button" class="page-link" data-page-id="${escapeHtml(page.id)}" aria-current="${page.id === activeId ? 'page' : 'false'}" dir="auto">${escapeHtml(page.title || 'Untitled')}</button></li>`).join('');
    renderMain();
  };

  const renameRow = (id, title) => {
    const page = pages.find(item => item.id === id);
    if (page) {
      page.title = title;
      renderList();
    }
  };

  const loadList = async () => {
    listStatus.dataset.state = '';
    listStatus.textContent = 'Loading…';
    try {
      const result = await api('?view=list');
      pages = (Array.isArray(result.notes) ? result.notes : []).map(note => ({id: note.id, title: note.title || ''}));
      renderList();
      listStatus.textContent = pages.length ? (result.hasMore ? 'Showing the first 100 pages.' : '') : 'No pages yet.';
    } catch (error) {
      listStatus.dataset.state = 'error';
      listStatus.textContent = error.message;
    }
  };

  const setEditable = on => {
    titleInput.disabled = !on;
    editor.disabled = !on;
    previewButton.disabled = !on;
  };

  const clearSkeleton = () => $('editorSkeleton')?.remove();

  const showEmpty = message => {
    clearSkeleton();
    activeId = null;
    mainView.hidden = true;
    mainLink.setAttribute('aria-current', 'false');
    pageView.hidden = true;
    emptyView.hidden = false;
    emptyText.textContent = message || (pages.length ? 'Pick a page from the list.' : 'No pages yet.');
    renderList();
  };

  const autosize = () => {
    editor.style.height = 'auto';
    editor.style.height = `${editor.scrollHeight}px`;
  };

  const showPage = note => {
    clearSkeleton();
    activeId = note.id;
    titleInput.value = note.title || '';
    editor.value = note.body || '';
    editor.dir = noteDirection(editor.value);
    preview.hidden = true;
    editor.hidden = false;
    formatBar.classList.remove('previewing');
    previewButton.setAttribute('aria-pressed', 'false');
    hiddenNote.hidden = !note.hidden;
    hiddenNote.textContent = note.hidden
      ? `${note.hidden} block${note.hidden === 1 ? '' : 's'} the Notepad can't edit here (images, tables, sub-pages) stay as they are in Notion.`
      : '';
    emptyView.hidden = true;
    pageView.hidden = false;
    setEditable(true);
    autosize();
    renderList();
    setSave('saved');
  };

  // Edits for one page merge into the newest queued change for that page.
  const queueEdit = (id, field, value) => {
    const last = unsaved[unsaved.length - 1];
    if (last?.id === id) last[field] = value;
    else unsaved.push({id, [field]: value});
  };

  // Sends queued changes one at a time. A failed change stays first in line and is retried with backoff.
  const drain = async () => {
    while (unsaved.length) {
      const change = unsaved.shift();
      const body = {action: 'update', id: change.id};
      if ('title' in change) body.title = change.title;
      if ('body' in change) body.body = change.body;
      setSave('saving');
      try {
        await api('', body);
        failures = 0;
      } catch (error) {
        if (error.status === 404) continue; // the page was deleted; nothing left to keep
        unsaved.unshift(change);
        failures++;
        setSave('error');
        retryTimer = setTimeout(saveNow, Math.min(30000, 2000 * 2 ** (failures - 1)));
        return;
      }
    }
    setSave('saved');
  };

  const saveNow = () => {
    clearTimeout(saveTimer);
    clearTimeout(retryTimer);
    queue = queue.catch(() => {}).then(drain);
    return queue;
  };

  const scheduleSave = () => {
    setSave('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 600);
  };

  const openPage = async id => {
    if (id === activeId) return;
    id = pages.find(page => sameId(page.id, id))?.id ?? id; // one spelling of the id everywhere
    setEditable(false);
    mainView.hidden = true;
    mainLink.setAttribute('aria-current', 'false');
    await saveNow(); // edits to the page being left go out first
    activeId = id;
    renderList();
    titleInput.value = '';
    editor.value = '';
    hiddenNote.hidden = true;
    emptyView.hidden = true;
    pageView.hidden = false;
    setSave('saving', 'Loading…');
    try {
      const note = await api(`?view=note&id=${encodeURIComponent(id)}`);
      if (activeId === id) showPage(note);
    } catch (error) {
      if (activeId === id) showEmpty(error.message);
    }
  };

  const createPage = async () => {
    try {
      const row = await api('', {action: 'create', title: 'Untitled', body: ''});
      pages.unshift({id: row.id, title: row.title || 'Untitled'});
      await openPage(row.id);
      if (activeId === row.id) {
        titleInput.focus();
        titleInput.select();
      }
    } catch (error) {
      listStatus.dataset.state = 'error';
      listStatus.textContent = error.message;
    }
  };

  // ---------------------------------------------------------------- editing

  titleInput.addEventListener('input', () => {
    if (!activeId) return;
    queueEdit(activeId, 'title', titleInput.value);
    renameRow(activeId, titleInput.value);
    scheduleSave();
  });
  titleInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      editor.focus();
    }
  });

  editor.addEventListener('input', () => {
    if (!activeId) return;
    queueEdit(activeId, 'body', editor.value);
    editor.dir = noteDirection(editor.value);
    autosize();
    scheduleSave();
  });
  window.addEventListener('resize', autosize);

  const MD_FORMATS = {
    bold: {wrap: ['**', '**'], ph: 'bold text'},
    italic: {wrap: ['*', '*'], ph: 'italic text'},
    strike: {wrap: ['~~', '~~'], ph: 'strikethrough'},
    code: {wrap: ['`', '`'], ph: 'code'},
    link: {wrap: ['[', '](https://)'], ph: 'link text'},
    heading: {prefix: '## ', ph: 'Heading'},
    quote: {prefix: '> ', ph: 'Quote'},
    ul: {prefix: '- ', ph: 'List item'},
    ol: {prefix: '1. ', ph: 'List item'},
    task: {prefix: '- [ ] ', ph: 'To-do'},
    divider: {wrap: ['\n', '\n'], ph: '---'},
  };

  const applyFormat = kind => {
    const format = MD_FORMATS[kind];
    if (!format || !activeId) return;
    let start = editor.selectionStart, end = editor.selectionEnd;
    if (format.prefix) {
      // Line formats apply to every line the selection touches.
      start = editor.value.lastIndexOf('\n', start - 1) + 1;
      const lineEnd = editor.value.indexOf('\n', end);
      end = lineEnd < 0 ? editor.value.length : lineEnd;
    }
    const selected = editor.value.slice(start, end);
    let text, selectFrom, selectTo;
    if (format.prefix) {
      text = (selected || format.ph).split('\n').map(line => format.prefix + line).join('\n');
      selectFrom = start;
      selectTo = start + text.length;
    } else {
      const inner = selected || format.ph;
      text = format.wrap[0] + inner + format.wrap[1];
      selectFrom = start + format.wrap[0].length;
      selectTo = selectFrom + inner.length;
    }
    editor.focus();
    editor.setSelectionRange(start, end);
    // execCommand keeps the browser's undo history; fall back where it is unavailable.
    if (!document.execCommand('insertText', false, text)) {
      editor.setRangeText(text, start, end, 'end');
      editor.dispatchEvent(new Event('input', {bubbles: true}));
    }
    editor.setSelectionRange(selectFrom, selectTo);
  };

  formatBar.addEventListener('mousedown', event => {
    if (event.target.closest('[data-md]')) event.preventDefault();
  });
  formatBar.addEventListener('click', event => {
    const button = event.target.closest('[data-md]');
    if (button) applyFormat(button.dataset.md);
  });

  previewButton.addEventListener('click', () => {
    const show = preview.hidden;
    preview.innerHTML = show ? markdown(editor.value) : '';
    preview.dir = noteDirection(editor.value);
    preview.hidden = !show;
    editor.hidden = show;
    formatBar.classList.toggle('previewing', show);
    previewButton.setAttribute('aria-pressed', String(show));
    if (!show) editor.focus();
  });

  editor.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      const kind = {b: 'bold', i: 'italic', k: 'link'}[key];
      if (kind) {
        event.preventDefault();
        applyFormat(kind);
      }
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
      editor.dispatchEvent(new Event('input', {bubbles: true}));
      return;
    }
    // Enter continues a list, quote or to-do; Enter on an empty item ends it.
    if (event.key === 'Enter' && !event.shiftKey && editor.selectionStart === editor.selectionEnd) {
      const caret = editor.selectionStart;
      const start = editor.value.lastIndexOf('\n', caret - 1) + 1;
      const match = editor.value.slice(start, caret).match(/^(\s*)([-*+] |\d+\. |> )(\[[ xX]\] )?(.*)$/);
      if (!match) return;
      event.preventDefault();
      if (!match[4].trim()) {
        editor.setRangeText('\n', start, caret, 'end');
      } else {
        const marker = /^\d/.test(match[2]) ? `${parseInt(match[2], 10) + 1}. ` : match[2];
        editor.setRangeText(`\n${match[1]}${marker}${match[3] ? '[ ] ' : ''}`, caret, caret, 'end');
      }
      editor.dispatchEvent(new Event('input', {bubbles: true}));
    }
  });

  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      saveNow();
    }
  });
  // Leaving the tab sends whatever is still waiting.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveNow();
    // The Assistant may have changed Notes utama while this tab was away.
    if (document.visibilityState === 'visible' && !mainView.hidden) loadMain();
  });

  // ---------------------------------------------------------------- Notes utama

  // Notion ids come with and without dashes; the list and the sidebar do not agree on which.
  const sameId = (a, b) => String(a).replace(/-/g, '').toLowerCase() === String(b).replace(/-/g, '').toLowerCase();
  const titleFor = item => pages.find(page => sameId(page.id, item.id))?.title || item.title || 'Untitled';

  const renderMain = () => {
    const special = mainItems.filter(item => item.special);
    const others = mainItems.filter(item => !item.special);
    const row = item => {
      const label = item.special ? 'Remove special' : 'Mark as special';
      return `
      <li class="main-row${item.special ? ' special' : ''}">
        <button type="button" class="main-open" data-open-id="${escapeHtml(item.id)}" dir="auto">${escapeHtml(titleFor(item))}</button>
        <button type="button" class="main-star" data-star-id="${escapeHtml(item.id)}" data-special="${item.special ? 'true' : 'false'}" aria-pressed="${item.special ? 'true' : 'false'}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 17l-5.3 2.6 1-5.8-4.2-4.1 5.9-.9z"/></svg></button>
        <button type="button" class="main-remove" data-remove-id="${escapeHtml(item.id)}" aria-label="Remove from Notes utama" title="Remove from Notes utama">×</button>
      </li>`;
    };
    mainSpecial.innerHTML = special.map(row).join('');
    mainOther.innerHTML = others.map(row).join('');
    mainSpecialGroup.hidden = special.length === 0;
    mainOtherGroup.hidden = others.length === 0;
    mainEmpty.hidden = mainItems.length > 0;
    mainCount.textContent = mainItems.length ? String(mainItems.length) : '';
  };

  const loadMain = async () => {
    try {
      const result = await api('?view=main');
      mainItems = Array.isArray(result.items) ? result.items : [];
      mainStatus.textContent = '';
    } catch (error) {
      mainStatus.textContent = error.message;
    }
    renderMain();
  };

  const updateMain = async body => {
    try {
      await api('', body);
      mainStatus.textContent = '';
    } catch (error) {
      mainStatus.textContent = error.message;
    }
    await loadMain();
  };

  const showMain = async () => {
    clearSkeleton();
    await saveNow(); // edits to the page being left go out first
    activeId = null;
    pageView.hidden = true;
    emptyView.hidden = true;
    mainView.hidden = false;
    mainLink.setAttribute('aria-current', 'page');
    renderList();
    await loadMain();
  };

  mainLink.addEventListener('click', () => {
    if (matchMedia('(max-width: 759px)').matches) app.dataset.sidebar = 'closed';
    showMain();
  });
  mainView.addEventListener('click', event => {
    const open = event.target.closest('[data-open-id]');
    if (open) {
      openPage(open.dataset.openId);
      return;
    }
    const star = event.target.closest('[data-star-id]');
    if (star) {
      updateMain({action: 'main_special', id: star.dataset.starId, special: star.dataset.special !== 'true'});
      return;
    }
    const remove = event.target.closest('[data-remove-id]');
    if (remove) updateMain({action: 'main_remove', id: remove.dataset.removeId});
  });

  // ---------------------------------------------------------------- pages

  pageList.addEventListener('click', event => {
    const button = event.target.closest('[data-page-id]');
    if (!button) return;
    if (matchMedia('(max-width: 759px)').matches) app.dataset.sidebar = 'closed';
    openPage(button.dataset.pageId);
  });

  $('sidebarToggle').addEventListener('click', () => {
    app.dataset.sidebar = app.dataset.sidebar === 'open' ? 'closed' : 'open';
  });
  $('refreshButton').addEventListener('click', () => {
    loadList();
    loadMain();
  });
  $('newPageButton').addEventListener('click', createPage);
  $('emptyNewPage').addEventListener('click', createPage);

  $('deleteButton').addEventListener('click', async () => {
    if (!activeId) return;
    const id = activeId;
    const title = titleInput.value.trim() || 'Untitled';
    const confirmed = await appDialog.confirm({
      title: 'Delete this page?',
      message: `“${title}” moves to the Notion trash.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!confirmed) return;
    unsaved = unsaved.filter(change => change.id !== id);
    try {
      await api('', {action: 'delete', id});
    } catch (error) {
      setSave('error');
      listStatus.dataset.state = 'error';
      listStatus.textContent = error.message;
      return;
    }
    pages = pages.filter(page => page.id !== id);
    showEmpty();
    if (pages[0]) openPage(pages[0].id);
  });

  $('exportButton').addEventListener('click', () => {
    if (!activeId) return;
    const title = titleInput.value.trim() || 'Untitled';
    const blob = new Blob([`# ${title}\n\n${editor.value}`], {type: 'text/markdown;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'page'}.md`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // The sidebar starts open on wide screens and closed on phones.
  app.dataset.sidebar = matchMedia('(min-width: 760px)').matches ? 'open' : 'closed';
  const voiceButton = window.addVoiceInputButton(editor, 'notepad-voice-input');
  formatBar.append(voiceButton);

  await loadList();
  await loadMain();
  if (pages.length) openPage(pages[0].id);
  else showEmpty();
});
