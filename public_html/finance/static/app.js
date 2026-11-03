// Finance = the Notion MoneyLine ledger. The server (moneyline-notion.php) reads and writes
// Notion; amounts there are rupiah and signed (money out is negative), so a wallet's balance
// is the sum of its rows. Corrections (Penyesuaian) and transfers move balances but are not
// income or spending, so the month's figures leave them out. Month, wallet and filters live
// in the URL, so a view can be shared and survives a reload.
const $ = id => document.getElementById(id);
const escapeHtml = globalThis.lifeOsHtml.escapeHtml;

const rupiah = value => new Intl.NumberFormat('id-ID', {style: 'currency', currency: 'IDR', maximumFractionDigits: 0}).format(value || 0);
const signed = value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${rupiah(Math.abs(value))}`;
const todayIso = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jakarta'}).format(new Date());
const monthLabel = month => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const shiftMonth = (month, step) => {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, number - 1 + step, 15));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};
const shortDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'});
// One hue per wallet, declared as tokens in style.css; a wallet added later falls back to muted.
const hueOf = name => `var(--hue-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}, var(--color-muted))`;
const initials = name => (name.match(/[A-Z]/g) || [name[0] || '?']).slice(0, 2).join('').toUpperCase();
// Wallet logos, kept in static/wallets. Square marks (cash, dana, ovo) fill a square; the rest are fitted whole in a white chip.
const WALLET_LOGOS = new Map([['bca', 'bca-logo.png'],['jago', 'jago.png'], ['dana', 'dana.png'], ['ovo', 'ovo.png'], ['seabank', 'seabank.png'], ['cash', 'cash.png']]);
const WALLET_SQUARE = new Set(['cash', 'dana', 'ovo']);

document.addEventListener('DOMContentLoaded', async () => {
  try { await window.appStorageReady; } catch { /* storage unavailable; the page still works */ }

  const params = new URLSearchParams(location.search);
  let month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') || '') ? params.get('month') : todayIso().slice(0, 7);
  let data = null;
  let sequence = 0;

  function syncUrl() {
    const next = new URLSearchParams();
    if (month !== todayIso().slice(0, 7)) next.set('month', month);
    if (params.get('tab') === 'credit' || new URLSearchParams(location.search).get('tab') === 'credit') next.set('tab', 'credit');
    history.replaceState(null, '', `${location.pathname}${next.size ? `?${next}` : ''}`);
  }

  const alertBox = (text) => { $('alertText').textContent = text; $('alert').hidden = !text; };
  let toastTimer;
  function toast(message, undo) {
    const box = $('toast');
    box.innerHTML = `<span>${escapeHtml(message)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
    if (undo) box.querySelector('button').onclick = () => { box.classList.remove('show'); undo(); };
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), undo ? 7000 : 3000);
  }

  async function request(body, query = '') {
    const options = {cache: 'no-store', redirect: 'error', headers: {Accept: 'application/json'}};
    if (body) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.headers['X-CSRF-Token'] = await appStorage.csrfToken();
      options.body = JSON.stringify(body);
    }
    const response = await fetch(`/moneyline-notion.php${query}`, options);
    let payload = null;
    try { payload = await response.json(); } catch { throw new Error('Notion returned an unreadable response.'); }
    if (!response.ok) throw new Error(payload?.error?.message || `Notion request failed (${response.status}).`);
    return payload.data;
  }

  // Loading: rows in the shape of the tables that are coming.
  function renderSkeleton() {
    const bar = width => `<span class="sk" style="width:${width}"></span>`;
    $('screen').hidden = false;
    $('hero').innerHTML = `<div class="hero-main" aria-hidden="true">${bar('90px')}${bar('220px')}</div><div class="alloc" aria-hidden="true">${bar('100%')}</div><div class="hero-month" aria-hidden="true">${Array.from({length: 3}, () => `<div>${bar('50%')}${bar('80%')}</div>`).join('')}</div>`;
    $('walletCards').innerHTML = Array.from({length: 6}, () => `<div class="wcard" aria-hidden="true">${bar('40%')}${bar('75%')}${bar('100%')}</div>`).join('');
    $('cats').innerHTML = Array.from({length: 4}, () => `<tr aria-hidden="true"><td>${bar('70%')}</td><td>${bar('70px')}</td></tr>`).join('');
  }

  // A month grid, Monday first: each day's net, how many entries made it, and a week total at the
  // end of every row. Balance corrections and transfers are excluded from the calendar.
  const compact = value => new Intl.NumberFormat('id-ID', {notation: 'compact', maximumFractionDigits: 1}).format(Math.abs(value));
  function renderCalendar() {
    const [year, number] = month.split('-').map(Number);
    const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
    const lead = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
    const byDay = new Map();
    for (const entry of data.entries) {
      if (!entry.date || ['Transfer', 'Penyesuaian'].includes(entry.category)) continue;
      const cell = byDay.get(entry.date) ?? {net: 0, count: 0};
      cell.net += entry.amount; cell.count += 1;
      byDay.set(entry.date, cell);
    }
    const scale = Math.max(1, ...[...byDay.values()].map(cell => Math.abs(cell.net)));
    const today = todayIso();
    const heads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(name => `<span class="cal-head" role="columnheader">${name}</span>`).join('') + '<span class="cal-head week" role="columnheader">Week</span>';
    let html = heads, weekNet = 0, weekCount = 0, column = 0;
    const closeWeek = () => { html += `<div class="cal-week ${weekNet < 0 ? 'neg' : weekNet > 0 ? 'pos' : ''}" role="gridcell">${weekCount ? signed(weekNet).replace(/Rp\s?/, '') : ''}</div>`; weekNet = 0; weekCount = 0; column = 0; };
    for (let i = 0; i < lead; i += 1) { html += '<div class="cal-cell blank" role="gridcell"></div>'; column += 1; }
    for (let d = 1; d <= days; d += 1) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const cell = byDay.get(iso);
      if (cell) { weekNet += cell.net; weekCount += cell.count; }
      const tone = !cell || cell.net === 0 ? '' : cell.net > 0 ? 'pos' : 'neg';
      const strength = cell ? Math.round(10 + 38 * Math.abs(cell.net) / scale) : 0;
      const body = `<span class="cal-day">${d}</span>${cell ? `<span class="cal-count">${cell.count} ${cell.count === 1 ? 'entry' : 'entries'}</span><span class="cal-net">${cell.net < 0 ? '−' : ''}${compact(cell.net)}</span>` : ''}`;
      html += cell
        ? `<div class="cal-cell has ${tone}${iso === today ? ' today' : ''}" style="--a:${strength}%" role="gridcell" aria-label="${shortDate(iso)}: ${signed(cell.net)}, ${cell.count} entries">${body}</div>`
        : `<div class="cal-cell${iso === today ? ' today' : ''}" role="gridcell">${body}</div>`;
      column += 1;
      if (column === 7) closeWeek();
    }
    if (column > 0) { while (column < 7) { html += '<div class="cal-cell blank" role="gridcell"></div>'; column += 1; } closeWeek(); }
    $('calGrid').innerHTML = html;
    const nets = [...byDay.values()];
    $('calStats').textContent = `${nets.reduce((sum, cell) => sum + cell.count, 0)} entries on ${nets.length} days, ${nets.filter(cell => cell.net > 0).length} in surplus, ${nets.filter(cell => cell.net < 0).length} in deficit`;
  }

  function render() {
    $('screen').removeAttribute('aria-busy');
    $('monthLabel').textContent = monthLabel(month);
    $('screen').hidden = !data;
    if (!data) return;
    const net = data.income - data.expense;
    const moved = new Map();
    for (const entry of data.entries) if (entry.wallet) moved.set(entry.wallet, (moved.get(entry.wallet) ?? 0) + entry.amount);
    const pool = data.wallets.filter(item => item.balance > 0).reduce((sum, item) => sum + item.balance, 0) || 1;

    // The boxes: the total and where it sits, then a card per wallet, empty ones included.
    const positive = data.wallets.filter(item => item.balance > 0);
    $('hero').innerHTML = `
      <div class="hero-main">
        <span>Total balance</span>
        <strong class="hero-amount">${rupiah(data.total)}</strong>
      </div>
      <div class="alloc" role="img" aria-label="Share of the balance held in each wallet">
        <div class="alloc-bar">${positive.map(item => `<i style="flex:${item.balance};background:${hueOf(item.name)}" title="${escapeHtml(item.name)}, ${Math.round(item.balance / pool * 100)}%"></i>`).join('')}</div>
        <ul class="alloc-legend">${positive.map(item => `<li><i style="background:${hueOf(item.name)}"></i>${escapeHtml(item.name)} <b>${Math.round(item.balance / pool * 100)}%</b></li>`).join('')}</ul>
      </div>
      <dl class="hero-month" aria-label="${escapeHtml(monthLabel(month))}">
        <div><dt>Income</dt><dd class="pos">${rupiah(data.income)}</dd></div>
        <div><dt>Spending</dt><dd class="neg">${rupiah(data.expense)}</dd></div>
        <div><dt>Net, without corrections</dt><dd class="${net < 0 ? 'neg' : 'pos'}">${signed(net)}</dd><small>${data.income > 0 ? `${Math.round(data.expense / data.income * 100)}% of income spent` : 'No income this month'}</small></div>
      </dl>`;
    $('walletCards').innerHTML = data.wallets.map(item => {
      const change = moved.get(item.name) ?? 0;
      const share = item.balance > 0 ? Math.round(item.balance / pool * 100) : 0;
      const empty = item.balance === 0 && change === 0;
      const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const logo = WALLET_LOGOS.get(slug);
      const mark = logo
        ? `<img class="wlogo${WALLET_SQUARE.has(slug) ? ' wlogo--square' : ''}" src="/finance/static/wallets/${logo}" alt="" aria-hidden="true">`
        : `<span class="glyph" aria-hidden="true">${escapeHtml(initials(item.name))}</span>`;
      return `<div class="wcard${empty ? ' empty' : ''}" style="--hue:${hueOf(item.name)}">
        <span class="wcard-top">${mark}<span class="wcard-name${logo ? ' is-hidden' : ''}">${escapeHtml(item.name)}</span><span class="wcard-share">${share}%</span></span>
        <strong class="wcard-balance ${item.balance < 0 ? 'neg' : ''}">${rupiah(item.balance)}</strong>
        <span class="wcard-bar" aria-hidden="true"><i style="transform:scaleX(${(share / 100).toFixed(3)})"></i></span>
        <span class="wcard-change ${change < 0 ? 'neg' : change > 0 ? 'pos' : ''}">${change === 0 ? 'No movement' : `${signed(change)} this month`}</span>
      </div>`;
    }).join('');

    const top = Math.max(1, ...data.categories.map(category => category.total));
    $('cats').innerHTML = data.categories.length
      ? data.categories.map(category => `<tr><td>${escapeHtml(category.name)}<span class="meter" aria-hidden="true"><i style="transform:scaleX(${(category.total / top).toFixed(3)})"></i></span></td><td class="num">${rupiah(category.total)}</td></tr>`).join('')
      : '<tr class="empty"><td colspan="2">No spending recorded this month.</td></tr>';

    renderCalendar();
  }

  async function load() {
    const mine = ++sequence;
    alertBox('');
    $('refresh').disabled = true;
    if (data) $('screen').setAttribute('aria-busy', 'true'); else renderSkeleton();
    try {
      const result = await request(null, `?month=${month}`);
      if (mine !== sequence) return;
      data = result;
      syncUrl();
    } catch (error) {
      if (mine !== sequence) return;
      data = null;
      alertBox(error.message);
    }
    $('refresh').disabled = false;
    render();
  }

  $('prevMonth').onclick = () => { month = shiftMonth(month, -1); load(); };
  $('nextMonth').onclick = () => { month = shiftMonth(month, 1); load(); };
  $('refresh').onclick = load;
  $('retry').onclick = load;
  // The shell asks for a refresh when the tab is opened again.
  addEventListener('message', event => { if (event.origin === location.origin && event.data?.type === 'finance-refresh' && data) load(); });

  load();
});
