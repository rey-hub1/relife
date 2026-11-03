// Finance → Credit: debts and subscriptions, listed and added by hand. The server (credit.php)
// applies the same rules as the Assistant, so a debt added here moves the wallet in the
// Notion MoneyLine exactly as one added in chat does. Amounts are full rupiah: what is typed
// is what is saved.
const $ = id => document.getElementById(id);
const escapeHtml = globalThis.lifeOsHtml.escapeHtml;

const rupiah = value => new Intl.NumberFormat('id-ID', {style: 'currency', currency: 'IDR', maximumFractionDigits: 0}).format(value || 0);
const shortDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
const DIRECTION_HINT = {
  owed_to_me: 'The money leaves the wallet you pick now. It comes back when they pay.',
  i_owe: 'The money arrives in the wallet you pick now.',
  i_owe_goods: 'Nothing moves: no wallet is needed and no balance changes until you pay.',
};

document.addEventListener('DOMContentLoaded', async () => {
  try { await window.appStorageReady; } catch { /* storage unavailable; the page still works */ }

  let state = null;
  let loaded = false;
  let sequence = 0;
  // A debt or bill changes wallet balances, so the Ledger tab reloads when it is shown again.
  let ledgerStale = false;
  // The row whose inline form is open: "<kind>:<key>", for example "pay:owed:andi".
  let openForm = '';
  let armed = '';

  let toastTimer;
  function toast(message) {
    const box = $('toast');
    box.innerHTML = `<span>${escapeHtml(message)}</span>`;
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), 3500);
  }
  const alertBox = text => { $('creditAlertText').textContent = text; $('creditAlert').hidden = !text; };

  async function request(body) {
    const options = {cache: 'no-store', redirect: 'error', headers: {Accept: 'application/json'}};
    if (body) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.headers['X-CSRF-Token'] = await appStorage.csrfToken();
      options.body = JSON.stringify(body);
    }
    const response = await fetch('/credit.php', options);
    let payload = null;
    try { payload = await response.json(); } catch { throw new Error('The server returned an unreadable response.'); }
    if (!response.ok) throw new Error(payload?.error?.message || `Request failed (${response.status}).`);
    return payload.data;
  }

  // ------------------------------------------------------------------ tabs

  function showTab(tab) {
    const credit = tab === 'credit';
    $('tabLedger').setAttribute('aria-pressed', String(!credit));
    $('tabCredit').setAttribute('aria-pressed', String(credit));
    $('ledgerPanel').hidden = credit;
    $('creditPanel').hidden = !credit;
    $('monthNav').hidden = credit;
    const params = new URLSearchParams(location.search);
    if (credit) params.set('tab', 'credit'); else params.delete('tab');
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    if (credit) {
      if (!loaded) load(); else if (ledgerStale) load();
    } else if (ledgerStale) {
      ledgerStale = false;
      // The Ledger page listens for this message from the shell; sending it to ourselves reuses it.
      postMessage({type: 'finance-refresh'}, location.origin);
    }
  }
  $('tabLedger').onclick = () => showTab('ledger');
  $('tabCredit').onclick = () => showTab('credit');

  // ---------------------------------------------------------------- loading

  function renderCreditSkeleton() {
    const bar = (width, height = '12px') => `<span class="sk" style="width:${width};height:${height}"></span>`;
    $('creditSummary').innerHTML = Array.from({length: 3}, () => `<div class="card" aria-hidden="true" style="padding:14px;">${bar('60px', '12px')}<div style="margin-top:8px;">${bar('110px', '22px')}</div></div>`).join('');
    $('owedRows').innerHTML = Array.from({length: 2}, () => `<tr aria-hidden="true"><td>${bar('90px')}</td><td class="hide-s">${bar('120px')}</td><td class="hide-s">${bar('70px')}</td><td class="num">${bar('80px')}</td><td></td></tr>`).join('');
    $('oweRows').innerHTML = Array.from({length: 2}, () => `<tr aria-hidden="true"><td>${bar('90px')}</td><td class="hide-s">${bar('120px')}</td><td class="hide-s">${bar('70px')}</td><td class="num">${bar('80px')}</td><td></td></tr>`).join('');
    $('subRows').innerHTML = Array.from({length: 2}, () => `<tr aria-hidden="true"><td>${bar('100px')}</td><td class="hide-s">${bar('40px')}</td><td class="hide-s">${bar('60px')}</td><td class="num">${bar('80px')}</td><td></td></tr>`).join('');
  }

  async function load() {
    const mine = ++sequence;
    alertBox('');
    $('creditRefresh').disabled = true;
    if (!state) renderCreditSkeleton();
    try {
      const result = await request(null);
      if (mine !== sequence) return;
      state = result;
      loaded = true;
    } catch (error) {
      if (mine !== sequence) return;
      alertBox(error.message);
    }
    $('creditRefresh').disabled = false;
    render();
  }
  $('creditRefresh').onclick = load;
  $('creditRetry').onclick = load;
  addEventListener('message', event => { if (event.origin === location.origin && event.data?.type === 'finance-refresh' && loaded && !$('creditPanel').hidden) load(); });

  // ---------------------------------------------------------------- rendering

  const walletOptions = (selected = '') => (state?.wallets || []).map(name => `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
  const personKey = person => person.trim().toLowerCase().replace(/\s+/g, ' ');

  // One row per person and side: several debts to the same person read as one total.
  function groups(side) {
    const map = new Map();
    for (const debt of (state?.debts || []).filter(item => item.side === side)) {
      const key = `${side}:${personKey(debt.person)}`;
      const group = map.get(key) || {key, side, person: debt.person, direction: debt.direction, amount: 0, notes: [], due: '', phone: '', goods: false};
      group.amount += debt.amount;
      if (debt.note) group.notes.push(debt.note);
      if (debt.dueDate && (!group.due || debt.dueDate < group.due)) group.due = debt.dueDate;
      if (debt.phone) group.phone = debt.phone;
      if (debt.direction === 'i_owe_goods') group.goods = true;
      map.set(key, group);
    }
    return [...map.values()];
  }

  function actionButtons(kind, key, labels) {
    return labels.map(([action, text]) => {
      const id = `${action}:${key}`;
      const danger = action === 'remove' || action === 'delete';
      const label = danger && armed === id ? 'Sure?' : text;
      return `<button type="button" class="btn small${danger ? ' danger' : ''}${armed === id ? ' armed' : ''}" data-action="${action}" data-key="${escapeHtml(key)}">${label}</button>`;
    }).join('');
  }

  function detailRow(group) {
    if (openForm === `pay:${group.key}`) {
      const verb = group.side === 'owed' ? 'Money comes into' : 'Money leaves';
      return `<tr class="detail"><td colspan="5"><form class="inline-form" data-form="pay" data-key="${escapeHtml(group.key)}">
        <label>Amount paid (Rp) <input name="amount" type="number" min="100" step="1" inputmode="numeric" placeholder="leave empty to settle ${rupiah(group.amount)}"></label>
        <label>Wallet <select name="wallet" required>${walletOptions()}</select></label>
        <button type="submit" class="btn primary small">Record payment</button>
        <span class="credit-hint">${verb} the wallet you pick.</span>
      </form></td></tr>`;
    }
    if (openForm === `phone:${group.key}`) {
      return `<tr class="detail"><td colspan="5"><form class="inline-form" data-form="phone" data-key="${escapeHtml(group.key)}">
        <label>WhatsApp number <input name="phone" inputmode="tel" maxlength="32" placeholder="081234567890" value="${escapeHtml(group.phone ? `+${group.phone}` : '')}" required></label>
        <button type="submit" class="btn primary small">Save number</button>
      </form></td></tr>`;
    }
    return '';
  }

  function debtRows(side) {
    const list = groups(side);
    if (!list.length) return `<tr class="empty"><td colspan="5">${side === 'owed' ? 'Nobody owes you anything.' : 'You do not owe anyone.'}</td></tr>`;
    return list.map(group => {
      const note = group.notes.join(', ');
      const phone = side === 'owed' ? (group.phone ? `<span class="meta">+${escapeHtml(group.phone)}</span>` : '<span class="meta">no number</span>') : '';
      const buttons = actionButtons('debt', group.key, side === 'owed'
        ? [['pay', 'Got paid'], ['phone', group.phone ? 'Number' : 'Add number'], ['remove', 'Remove']]
        : [['pay', 'Pay'], ['remove', 'Remove']]);
      return `<tr><td class="name">${escapeHtml(group.person)}${phone}${note ? `<span class="sub">${escapeHtml(note)}</span>` : ''}</td>
        <td class="hide-s">${note ? escapeHtml(note) : '<span class="muted">·</span>'}</td>
        <td class="hide-s date">${group.due ? shortDate(group.due) : '<span class="muted">·</span>'}</td>
        <td class="num">${rupiah(group.amount)}</td>
        <td class="actions">${buttons}</td></tr>${detailRow(group)}`;
    }).join('');
  }

  function subRows() {
    const list = state?.recurring || [];
    if (!list.length) return '<tr class="empty"><td colspan="5">No subscriptions yet.</td></tr>';
    return list.map(item => {
      const amount = item.amount > 0 ? rupiah(item.amount) : '<span class="muted">varies</span>';
      const status = item.active ? '' : '<span class="tag">paused</span> ';
      const last = item.lastCharged ? `<span class="meta">last charged ${escapeHtml(item.lastCharged)}</span>` : '';
      const buttons = actionButtons('sub', item.name, [[item.active ? 'stop' : 'resume', item.active ? 'Pause' : 'Resume'], ['delete', 'Delete']]);
      return `<tr class="${item.active ? '' : 'neutral'}"><td class="name">${status}${escapeHtml(item.name)}<span class="sub">day ${item.day} · ${escapeHtml(item.wallet)}</span>${last}</td>
        <td class="hide-s num">${item.day}</td><td class="hide-s">${escapeHtml(item.wallet)}</td>
        <td class="num">${amount}</td><td class="actions">${buttons}</td></tr>`;
    }).join('');
  }

  function render() {
    const notice = state?.notice || '';
    $('creditNotice').textContent = notice;
    $('creditNotice').hidden = !notice;

    const owed = groups('owed').reduce((sum, group) => sum + group.amount, 0);
    const owe = groups('owe').reduce((sum, group) => sum + group.amount, 0);
    const monthly = (state?.recurring || []).filter(item => item.active).reduce((sum, item) => sum + item.amount, 0);
    $('creditSummary').innerHTML = state
      ? `<div><span>Owed to you</span><strong class="pos">${rupiah(owed)}</strong><small>${groups('owed').length} ${groups('owed').length === 1 ? 'person' : 'people'}</small></div>
         <div><span>You owe</span><strong class="${owe ? 'neg' : ''}">${rupiah(owe)}</strong><small>${groups('owe').length} ${groups('owe').length === 1 ? 'person' : 'people'}</small></div>
         <div><span>Subscriptions per month</span><strong>${rupiah(monthly)}</strong><small>${(state.recurring || []).filter(item => item.active).length} active</small></div>`
      : '';

    $('owedRows').innerHTML = state ? debtRows('owed') : '';
    $('oweRows').innerHTML = state ? debtRows('owe') : '';
    $('subRows').innerHTML = state ? subRows() : '';

    // The add forms keep what is typed; only the choices that depend on the server are refreshed.
    const keepWallet = $('debtWallet').value;
    $('debtWallet').innerHTML = walletOptions(keepWallet);
    const keepSub = $('subWallet').value;
    $('subWallet').innerHTML = walletOptions(keepSub);
    if (!$('subCategory').options.length) $('subCategory').innerHTML = (state?.categories || ['Tagihan']).map(name => `<option>${escapeHtml(name)}</option>`).join('');
    syncDebtForm();
  }

  function syncDebtForm() {
    const direction = $('debtDirection').value;
    const goods = direction === 'i_owe_goods';
    $('debtWalletField').hidden = goods;
    $('debtWallet').required = !goods;
    $('debtNoteField').hidden = direction === 'owed_to_me';
    $('debtWalletLabel').textContent = direction === 'owed_to_me' ? 'Paid out of' : 'Received in';
    $('debtHint').textContent = DIRECTION_HINT[direction];
  }
  $('debtDirection').onchange = syncDebtForm;

  // ------------------------------------------------------------------ actions

  async function act(body, done) {
    alertBox('');
    try {
      const result = await request(body);
      ledgerStale = true;
      armed = '';
      openForm = '';
      await load();
      toast(done(result));
      return true;
    } catch (error) {
      toast(error.message);
      return false;
    }
  }

  function toggleForm(formId, buttonId, open) {
    $(formId).hidden = !open;
    $(buttonId).setAttribute('aria-expanded', String(open));
  }
  $('debtToggle').onclick = () => { const open = $('debtForm').hidden; toggleForm('debtForm', 'debtToggle', open); if (open) $('debtPerson').focus(); };
  $('subToggle').onclick = () => { const open = $('subForm').hidden; toggleForm('subForm', 'subToggle', open); if (open) $('subName').focus(); };

  $('debtForm').onsubmit = async event => {
    event.preventDefault();
    const direction = $('debtDirection').value;
    const goods = direction === 'i_owe_goods';
    const body = {action: 'debt_add', person: $('debtPerson').value.trim(), direction, amount: Number($('debtAmount').value)};
    if (!goods) body.wallet = $('debtWallet').value;
    if (direction !== 'owed_to_me' && $('debtNote').value.trim()) body.note = $('debtNote').value.trim();
    if ($('debtDue').value) body.due_date = $('debtDue').value;
    if ($('debtPhone').value.trim()) body.phone = $('debtPhone').value.trim();
    $('debtSave').disabled = true;
    const ok = await act(body, result => result.duplicate ? result.message : `Saved. ${result.message}`);
    $('debtSave').disabled = false;
    if (ok) { $('debtForm').reset(); toggleForm('debtForm', 'debtToggle', false); syncDebtForm(); }
  };

  $('subForm').onsubmit = async event => {
    event.preventDefault();
    const body = {action: 'recurring_add', name: $('subName').value.trim(), amount: Number($('subAmount').value), wallet: $('subWallet').value, day_of_month: Number($('subDay').value), category: $('subCategory').value};
    $('subSave').disabled = true;
    const ok = await act(body, result => result.duplicate ? result.message : `${body.name} added.`);
    $('subSave').disabled = false;
    if (ok) { $('subForm').reset(); toggleForm('subForm', 'subToggle', false); }
  };

  const findGroup = key => groups(key.startsWith('owed:') ? 'owed' : 'owe').find(group => group.key === key);

  // Buttons in the tables.
  $('creditPanel').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const {action, key} = button.dataset;
    if (action === 'pay' || action === 'phone') {
      openForm = openForm === `${action}:${key}` ? '' : `${action}:${key}`;
      armed = '';
      render();
      $('creditPanel').querySelector('.inline-form input, .inline-form select')?.focus();
      return;
    }
    // Removing is two clicks: the first arms the button, the second does it.
    if (action === 'remove' || action === 'delete') {
      const id = `${action}:${key}`;
      if (armed !== id) { armed = id; render(); return; }
      if (action === 'remove') {
        const group = findGroup(key);
        if (group) act({action: 'debt_delete', person: group.person, direction: group.direction}, result => `Removed${result.balance_restored ? `; ${rupiah(result.balance_restored)} put back in the wallet` : ''}.`);
      } else {
        act({action: 'recurring_delete', name: key}, () => `${key} deleted. Entries already in the ledger stay.`);
      }
      return;
    }
    if (action === 'stop' || action === 'resume') act({action: `recurring_${action}`, name: key}, () => action === 'stop' ? `${key} paused.` : `${key} resumed.`);
  });

  // Inline forms in the tables.
  $('creditPanel').addEventListener('submit', event => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const group = findGroup(form.dataset.key);
    if (!group) return;
    const data = new FormData(form);
    if (form.dataset.form === 'pay') {
      const body = {action: 'debt_paid', person: group.person, direction: group.direction, wallet: String(data.get('wallet') || '')};
      if (String(data.get('amount') || '').trim() !== '') body.amount = Number(data.get('amount'));
      act(body, result => result.settled ? 'Settled.' : `${rupiah(result.paid)} recorded. ${rupiah(result.remaining)} still open.`);
    } else {
      act({action: 'debt_phone', person: group.person, phone: String(data.get('phone') || '')}, () => 'Number saved.');
    }
  });

  // Opened straight on the Credit tab from a link or a reload.
  if (new URLSearchParams(location.search).get('tab') === 'credit') showTab('credit');
  else render();
});
