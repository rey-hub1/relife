import './html-escape.js?v=issue19-1';
import './goal-progress.js?v=money-1';
import { refreshWeatherCard } from './weather.js?v=weather-hourly-uv-1';

const readJson = (key) => {
  try { return JSON.parse(appStorage.getItem(key) || 'null'); } catch { return null; }
};
const number = (value) => new Intl.NumberFormat('en-US').format(Number(value) || 0);
const $ = (id) => document.getElementById(id);
// Escape stored text before it goes into innerHTML templates.
const esc = globalThis.lifeOsHtml.escapeHtml;
const set = (id, value) => { const node = $(id); if (node) node.textContent = value; };
const isArray = (value) => Array.isArray(value);
const safeArray = (value) => isArray(value) ? value : [];
const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, Number(value) || 0));
const ARROW_UP = '<svg class="darr" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2l4.5 7h-9z" fill="currentColor"/></svg>';
const ARROW_DOWN = '<svg class="darr" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 10L1.5 3h9z" fill="currentColor"/></svg>';

const jakartaKeyNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const jakartaDayOfWeek = () => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', weekday: 'long' }).format(new Date());
const jakartaLongDate = () => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());
const jakartaHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const jakartaClockNow = () => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date());

function tickClock() {
  const node = $('dashboard-clock');
  if (node) node.textContent = jakartaClockNow();
}

function addDaysISO(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
function weekdayShort(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d) + 43200000));
}
// Dithered sculpture that dissolves to full colour around the cursor. Falls back to the plain <img> if WebGL or the CDN fails.
async function mountHeroVeil(main) {
  const figure = main.querySelector('.dash-hero-art');
  const img = figure?.querySelector('img');
  if (!figure || !img || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const host = document.createElement('div');
  host.className = 'dash-hero-veil';
  figure.append(host);
  try {
    const { mountDitherVeil } = await import('./dither-veil.js?v=veil-1');
    const ink = getComputedStyle(document.body).backgroundColor;
    const [r, g, b] = ink.match(/\d+/g).map(Number);
    const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    await mountDitherVeil(host, img.src, {
      pattern: 'floyd', pixelSize: 1, inkColor: hex, paperColor: '#d9d5c7',
      revealRadius: 40, softness: 0.6, linger: 1, fit: 'contain'
    }, figure);
    img.style.display = 'none';
  } catch {
    host.remove();
  }
}

export function mountDashboard() {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'assets/dashboard.css?v=money-cards-compact-1';
  document.head.append(stylesheet);
  const nav = document.querySelector('.os-nav nav');
  if (nav && !nav.querySelector('a[href="#dashboard"]')) {
    const overview = document.createElement('a');
    overview.href = '#dashboard';
    overview.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg> Overview';
    // Assistant owns the brand link and the first slot; Overview sits right after it.
    const assistantLink = nav.querySelector('a[href="#assistant"]');
    if (assistantLink) assistantLink.after(overview); else nav.prepend(overview);
  }
  const skip = document.createElement('a');
  skip.className = 'skip-link';
  skip.href = '#dashboard-heading';
  skip.textContent = 'Skip to main content';
  document.body.prepend(skip);

  const main = document.createElement('main');
  main.id = 'dashboard';
  main.className = 'dashboard';
  main.setAttribute('aria-labelledby', 'dashboard-heading');
  main.innerHTML = `
    <header class="dash-topbar" aria-labelledby="dashboard-heading">
      <div class="dash-topbar-copy">
        <div class="dash-telemetry-strip" aria-label="System status">
          <span class="telemetry-pill telemetry-pulse"><i class="telemetry-dot" aria-hidden="true"></i>ONLINE</span>
          <span class="telemetry-tag">RELIFE / OVERVIEW</span>
          <span class="telemetry-tag">JAKARTA [UTC+07:00]</span>
          <span class="telemetry-tag">YOUR PERSONAL WORKSPACE</span>
        </div>
        <h1 id="dashboard-heading" tabindex="-1"></h1>
        <p class="dash-lead"></p>
      </div>
      <div class="dash-date-chip" aria-label="Today in Jakarta">
        <div class="dash-clock-wrap"><time id="dashboard-clock" aria-label="Live Jakarta time">--:--:--</time></div>
        <time id="dashboard-date"></time>
        <small id="dashboard-weekday"></small>
      </div>
    </header>

    <div class="dash-hero">
    <div class="dash-hero-main">
    <section class="dash-score" aria-label="Productivity score">
      <div class="score-ring-wrap" aria-hidden="true">
        <svg viewBox="0 0 120 120">
          <circle class="ring-bg" cx="60" cy="60" r="52"/>
          <circle class="ring-fg" id="ring-fg" cx="60" cy="60" r="52" fill="none" stroke-dasharray="326.73" stroke-dashoffset="326.73"/>
        </svg>
        <div class="score-center"><strong id="score-value">0</strong><span>Index</span></div>
      </div>
      <div class="score-head">
        <div class="score-head-row">
          <span class="dash-kicker">TODAY · PERFORMANCE BENCHMARK</span>
          <div class="score-meta-badges">
            <span class="score-grade">GRADE <em id="score-grade">—</em></span>
            <span class="score-delta" id="score-delta"></span>
          </div>
        </div>
        <h2>Your productivity pulse</h2>
        <p id="score-copy">A live composite of how your day is shaping up across habits, goals and work.</p>
        <div class="score-parts" aria-label="Score breakdown">
          <div class="score-part part-habits"><small>Habits</small><strong id="part-habits">0</strong><span class="part-track"><span class="part-fill" id="fill-habits"></span></span></div>
          <div class="score-part part-goals"><small>Goals</small><strong id="part-goals">0</strong><span class="part-track"><span class="part-fill" id="fill-goals"></span></span></div>
          <div class="score-part part-work"><small>Work</small><strong id="part-work">0</strong><span class="part-track"><span class="part-fill" id="fill-work"></span></span></div>
        </div>
      </div>
    </section>

    <section class="dash-metrics" aria-label="Key metrics today">
      <a href="#habittify" class="dash-metric metric-habits"><div class="metric-top"><span class="metric-symbol symbol-habit" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span><span class="metric-delta flat" id="habit-delta">—</span></div><span class="metric-label">Habits completed</span><span class="metric-value-row"><strong class="metric-value" id="m-habits">0</strong><span class="metric-unit" id="m-habits-unit">/ 0</span></span><span class="metric-foot" id="m-habits-foot">Loading…</span><span class="metric-track"><span id="m-habits-track"></span></span></a>
      <a href="#goals" class="dash-metric metric-goals"><div class="metric-top"><span class="metric-symbol symbol-goal" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg></span><span class="metric-delta flat" id="goal-delta">—</span></div><span class="metric-label">Active goals</span><span class="metric-value-row"><strong class="metric-value" id="m-goals">0</strong><span class="metric-unit">open</span></span><span class="metric-foot" id="m-goals-foot"></span></a>
      <a href="#kanban" class="dash-metric metric-work"><div class="metric-top"><span class="metric-symbol symbol-work" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="5" height="16" rx="1"/><rect x="9.5" y="4" width="5" height="11" rx="1"/><rect x="16" y="4" width="5" height="7" rx="1"/></svg></span><span class="metric-delta flat" id="task-delta">—</span></div><span class="metric-label">Cards in flight</span><span class="metric-value-row"><strong class="metric-value" id="m-tasks">0</strong><span class="metric-unit">moving</span></span><span class="metric-foot" id="m-tasks-foot"></span><span class="metric-track"><span id="m-tasks-track"></span></span></a>
    </section>
    </div>
    <figure class="dash-hero-art" aria-hidden="true"><img src="assets/img/dash-sculpture-3.png" alt="" width="600" height="872" decoding="async"></figure>
    </div>

    <section class="kish-weather dash-panel" id="kish-weather" aria-labelledby="kish-weather-title" aria-busy="true">
      <header class="weather-heading"><div><span class="card-kicker">Your daily outlook</span><h2 id="kish-weather-title">Local weather</h2></div><div class="weather-actions"><span class="kish-weather-live" id="kish-weather-status" role="status">Loading forecast</span><a href="#settings" class="weather-location-link">Change location ↗</a><button type="button" id="weather-retry" aria-label="Refresh weather">↻</button></div></header>
      <div class="weather-overview">
        <div class="weather-current"><div><span class="kish-weather-label">Right now</span><div class="kish-weather-temperature" id="kish-weather-temperature">—<small>°C</small></div><p id="kish-weather-condition">Fetching current conditions…</p><span class="weather-range" id="weather-range">High — · Low —</span></div><div class="kish-weather-icon" id="kish-weather-icon" aria-hidden="true"></div></div>
        <dl class="kish-weather-details"><div><dt>Feels like</dt><dd id="kish-weather-feels">—</dd></div><div><dt>Wind</dt><dd id="kish-weather-wind">—</dd></div><div><dt>Humidity</dt><dd id="kish-weather-humidity">—</dd></div><div><dt>Chance of rain</dt><dd id="weather-rain">—</dd></div></dl>
        <section class="weather-uv-panel" aria-labelledby="weather-uv-title"><div class="weather-uv-heading"><h3 id="weather-uv-title" class="kish-weather-label">UV index</h3><span id="weather-uv-time">Hourly forecast</span></div><strong id="weather-uv" data-level="unavailable">—</strong><div id="weather-uv-hours" class="weather-uv-hours" data-state="loading" role="list" aria-label="Hourly UV forecast for the next 12 hours" tabindex="0">Loading hourly UV…</div><small>Hourly average · location’s local time</small></section>
      </div>
      <div class="kish-weather-forecast" id="kish-weather-forecast" aria-label="Next seven days forecast"><div class="weather-forecast-heading"><span class="kish-weather-label">The week ahead</span><span>High / low · rain chance</span></div><div class="kish-forecast-days">Loading your 7-day forecast…</div></div>
      <footer class="kish-weather-footer"><span id="kish-weather-updated">Loading local forecast</span><span>Forecast by <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a></span></footer>
    </section>

    <section class="dash-row dash-panel" aria-label="Habit chart">
      <article class="dash-cell"><div class="card-head"><div><span class="card-kicker">HABITS · LAST 14 DAYS</span><h3 class="card-title">Completion rate</h3></div><div class="card-extra"><strong id="habit-14-avg">0%</strong>avg daily</div></div><div id="habit-chart" class="chart-slot"></div></article>
    </section>

    <section class="dash-row dash-panel heat" aria-label="Habit heatmap and insights">
      <article class="dash-cell"><div class="card-head"><div><span class="card-kicker">STREAK MAP · 16 WEEKS</span><h3 class="card-title">Habit streak</h3></div><div class="card-extra" id="heat-extra"></div></div><div class="heat-wrap"><div class="heat-cells" id="heat-grid" role="img" aria-label="Daily habit completion for the last sixteen weeks"></div></div><div class="heat-legend"><span>Less</span><i class="level-0"></i><i class="level-1"></i><i class="level-2"></i><i class="level-3"></i><i class="level-4"></i><span>More</span></div></article>
      <article class="dash-cell"><div class="card-head"><div><span class="card-kicker">INSIGHTS</span><h3 class="card-title">Signals worth knowing</h3></div></div><div class="insight-list" id="insight-list"><div class="insight-item" aria-hidden="true"><span class="sk-round sk" style="width:32px;height:32px;flex:none;"></span><div style="flex:1;"><div class="sk" style="width:60%;height:14px;margin-bottom:6px;"></div><div class="sk" style="width:85%;height:12px;"></div></div></div><div class="insight-item" aria-hidden="true"><span class="sk-round sk" style="width:32px;height:32px;flex:none;"></span><div style="flex:1;"><div class="sk" style="width:50%;height:14px;margin-bottom:6px;"></div><div class="sk" style="width:75%;height:12px;"></div></div></div></div></article>
    </section>

    <section class="dash-row dash-panel tri" aria-label="Goals, workflow and finance">
      <article class="dash-cell"><div class="card-head"><div><span class="card-kicker">TARGETS</span><h3 class="card-title">Goal progress</h3></div></div><div id="goal-list"><div class="goal-row" aria-hidden="true"><div class="goal-head"><span class="sk" style="width:120px;height:14px;"></span><span class="sk" style="width:32px;height:14px;"></span></div><span class="goal-track"><span class="sk" style="width:65%;height:6px;"></span></span><span class="goal-meta"><span class="sk" style="width:80px;height:10px;"></span><span class="sk-pill sk" style="width:50px;height:14px;"></span></span></div><div class="goal-row" aria-hidden="true"><div class="goal-head"><span class="sk" style="width:140px;height:14px;"></span><span class="sk" style="width:32px;height:14px;"></span></div><span class="goal-track"><span class="sk" style="width:40%;height:6px;"></span></span><span class="goal-meta"><span class="sk" style="width:70px;height:10px;"></span><span class="sk-pill sk" style="width:50px;height:14px;"></span></span></div><div class="goal-row" aria-hidden="true"><div class="goal-head"><span class="sk" style="width:100px;height:14px;"></span><span class="sk" style="width:32px;height:14px;"></span></div><span class="goal-track"><span class="sk" style="width:85%;height:6px;"></span></span><span class="goal-meta"><span class="sk" style="width:90px;height:10px;"></span><span class="sk-pill sk" style="width:50px;height:14px;"></span></span></div></div></article>
      <article class="dash-cell"><div class="card-head"><div><span class="card-kicker">WORKFLOW</span><h3 class="card-title">Kanban load</h3></div></div><div id="flow-body"><div class="flow-stack sk" aria-hidden="true" style="height:8px;"></div><div class="flow-legend" aria-hidden="true"><span class="flow-item"><span class="sk" style="width:60px;height:12px;"></span><span class="sk" style="width:20px;height:12px;"></span></span><span class="flow-item"><span class="sk" style="width:70px;height:12px;"></span><span class="sk" style="width:20px;height:12px;"></span></span><span class="flow-item"><span class="sk" style="width:50px;height:12px;"></span><span class="sk" style="width:20px;height:12px;"></span></span><span class="flow-item"><span class="sk" style="width:65px;height:12px;"></span><span class="sk" style="width:20px;height:12px;"></span></span></div><div class="flow-stats" aria-hidden="true"><span class="flow-stat"><span class="sk" style="width:40px;height:10px;margin-bottom:4px;"></span><span class="sk" style="width:24px;height:16px;"></span></span><span class="flow-stat"><span class="sk" style="width:40px;height:10px;margin-bottom:4px;"></span><span class="sk" style="width:24px;height:16px;"></span></span><span class="flow-stat"><span class="sk" style="width:40px;height:10px;margin-bottom:4px;"></span><span class="sk" style="width:24px;height:16px;"></span></span></div></div></article>
      <article class="dash-cell"><div class="card-head"><div><span class="card-kicker">FINANCE · CURRENT PERIOD</span><h3 class="card-title">Spend watch</h3></div></div><div id="fin-body"><div class="fin-balance" aria-hidden="true"><span class="sk" style="width:140px;height:24px;"></span></div><div class="fin-sub" aria-hidden="true"><span class="sk-pill sk" style="width:70px;height:18px;"></span><span class="sk-pill sk" style="width:80px;height:18px;"></span></div><div class="fin-cats" aria-hidden="true"><div class="fin-cat"><div class="fin-cat-head"><span class="sk" style="width:80px;height:12px;"></span><span class="sk" style="width:50px;height:12px;"></span></div><div class="fin-cat-track"><span class="sk" style="width:70%;height:4px;"></span></div></div><div class="fin-cat"><div class="fin-cat-head"><span class="sk" style="width:100px;height:12px;"></span><span class="sk" style="width:45px;height:12px;"></span></div><div class="fin-cat-track"><span class="sk" style="width:45%;height:4px;"></span></div></div></div></div></article>
    </section>

    <section class="dashboard-money-goals" id="dashboard-money-goals" aria-labelledby="money-goals-title" hidden>
      <header class="money-goals-heading"><h2 id="money-goals-title">Finance goals</h2><a href="#goals">All goals ↗</a></header>
      <div class="money-goals-grid" id="money-goal-cards"></div>
    </section>

    <nav class="dash-launch" aria-label="Applications quick launch">
      <a href="#focus"><span class="launch-key">1</span><i class="dot-focus" aria-hidden="true"></i>Focus</a>
      <a href="#finance"><span class="launch-key">2</span><i class="dot-finance" aria-hidden="true"></i>Finance</a>
      <a href="#habittify"><span class="launch-key">3</span><i class="dot-habits" aria-hidden="true"></i>Habits</a>
      <a href="#task"><span class="launch-key">4</span><i class="dot-task" aria-hidden="true"></i>Task</a>
      <a href="#kanban"><span class="launch-key">5</span><i class="dot-kanban" aria-hidden="true"></i>Kanban</a>
      <a href="#goals"><span class="launch-key">6</span><i class="dot-goals" aria-hidden="true"></i>Goals</a>
      <a href="#notes"><span class="launch-key">7</span><i class="dot-notes" aria-hidden="true"></i>Notes</a>
      <a href="#notepad"><span class="launch-key">8</span><i class="dot-notepad" aria-hidden="true"></i>Notepad</a>
      <a href="#calendar"><span class="launch-key">9</span><i class="dot-calendar" aria-hidden="true"></i>Calendar</a>
    </nav>
    <p class="dash-privacy"><span class="privacy-badge">LOCAL_FIRST</span> Your telemetry and personal data reside on this self-hosted server.</p>`;

  document.getElementById('focus').before(main);
  mountHeroVeil(main);
  tickClock();
  setInterval(tickClock, 1000);
  if ('ResizeObserver' in window) { let seen = 0; new ResizeObserver(() => { const width = $('habit-chart')?.clientWidth || 0; if (Math.abs(width - seen) > 4) { seen = width; redrawCharts(); } }).observe($('habit-chart')); }
  addEventListener('storage', () => { if (!main.hidden) refreshDashboard(); });
  addEventListener('app-storage-change', () => { if (!main.hidden) refreshDashboard(); });
  addEventListener('focus', () => { if (!main.hidden) { appStorage.sync(); refreshDashboard(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !main.hidden) { appStorage.sync(); refreshDashboard(); } });
  // Keep in-progress focus time and other devices' changes current while open.
  setInterval(() => { if (!document.hidden && !main.hidden) { appStorage.sync(); refreshDashboard(); } }, 60000);
}

let refreshSequence = 0;
let lastScore = 0;

export async function refreshDashboard() {
  const sequence = ++refreshSequence;
  refreshWeatherCard();
  const today = jakartaKeyNow();
  const hour = jakartaHour();
  const greeting = hour < 6 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : hour < 21 ? 'Good evening' : 'Winding down';
  $('dashboard-heading').textContent = greeting + '.';
  $('dashboard-heading').nextElementSibling.textContent = 'Live analytics across everything that moves your life and work forward.';
  $('dashboard-date').textContent = jakartaLongDate();
  $('dashboard-weekday').textContent = jakartaDayOfWeek();

  // ── goals ──────────────────────────────────────────────────────────
  const goalsData = readJson('edi_goals_v1');
  const goals = safeArray(goalsData?.goals).filter(g => g && g.status !== 'archived');
  const hasMoneyGoals = goals.some(goal => goal.progressSource === 'money');
  renderMoneyGoals(goals, null, true);
  const [goalHabitContext, goalFinance] = await Promise.all([
    goals.some(goal => goal.progressSource === 'habit') ? LifeGoalProgress.load(goals).catch(() => null) : null,
    hasMoneyGoals ? LifeGoalProgress.loadFinance().catch(() => null) : null,
  ]);
  if (sequence !== refreshSequence) return;
  renderMoneyGoals(goals, goalFinance);
  const activeGoals = goals.filter(g => LifeGoalProgress.result(g,goalHabitContext,goalFinance).pct!==100);
  const goalProgress = activeGoals.map(g => {
    const p=LifeGoalProgress.result(g,goalHabitContext,goalFinance);
    return {goal:g,total:p.total,done:p.done,pct:p.pct,unit:p.unit};
  });
  const knownGoalProgress=goalProgress.filter(g=>g.pct!==null);
  const goalAvg = knownGoalProgress.length ? knownGoalProgress.reduce((sum, g) => sum + g.pct, 0) / knownGoalProgress.length : 0;
  const dueSoon = activeGoals.filter(g => {
    if (!g.deadline) return false;
    return (new Date(g.deadline + 'T00:00:00') - new Date(today + 'T00:00:00')) <= 7 * 86400000;
  }).length;
  const goalDelta = $('goal-delta');
  if (goalDelta) { goalDelta.textContent = dueSoon ? `${number(dueSoon)} soon` : 'on track'; goalDelta.className = 'metric-delta flat'; }
  set('m-goals', number(activeGoals.length));
  set('m-goals-foot', dueSoon ? `${number(dueSoon)} due within a week · avg ${number(Math.round(goalAvg))}%` : `avg progress ${number(Math.round(goalAvg))}%`);
  set('part-goals', `${number(Math.round(goalAvg))}%`);
  animateFill('fill-goals', goalAvg);

  // ── kanban ─────────────────────────────────────────────────────────
  const boardsData = readJson('kanban_boards_v1');
  const boards = safeArray(boardsData?.boards);
  const allCards = boards.flatMap(board => safeArray(board?.columns).flatMap(col => safeArray(col?.cards).map(card => ({ board: board.name, column: col.name || '', card }))));
  const doneCards = allCards.filter(item => /done/i.test(item.column)).length;
  const inFlight = allCards.filter(item => !/done/i.test(item.column)).length;
  const doneShare = allCards.length ? doneCards / allCards.length * 100 : 100;
  const taskDelta = $('task-delta');
  if (taskDelta) { taskDelta.textContent = `${number(Math.round(doneShare))}% done`; taskDelta.className = 'metric-delta flat'; }
  set('m-tasks', number(inFlight));
  set('m-tasks-foot', `${number(doneCards)} done · ${number(allCards.length)} total across ${number(boards.length)} board${boards.length === 1 ? '' : 's'}`);
  animateFill('m-tasks-track', doneShare);
  const donePulse = Math.round(doneShare);
  set('part-work', `${number(donePulse)}%`);
  animateFill('fill-work', doneShare);

  // ── habit data (async) ─────────────────────────────────────────────
  let habits = [];
  let logs = {};
  let habitsOk = false;
  try {
    const start16 = addDaysISO(today, -(16 * 7 - 1));
    const [habitResponse, logResponse] = await Promise.all([
      fetch('habittify/api.php?route=habits', { headers: { Accept: 'application/json' } }),
      fetch(`habittify/api.php?route=logs&start=${start16}&end=${today}`, { headers: { Accept: 'application/json' } })
    ]);
    if (!habitResponse.ok || !logResponse.ok) throw new Error('unavailable');
    const [habitData, logData] = await Promise.all([habitResponse.json(), logResponse.json()]);
    if (sequence !== refreshSequence) return;
    habits = safeArray(habitData.habits);
    logs = logData.logs || {};
    habitsOk = true;
  } catch {
    if (sequence !== refreshSequence) return;
  }
  // MySQL returns habit IDs as strings while the logs API emits integers.
  const habitIds = new Set(habits.map(h => String(h.id)));
  const totalHabits = habits.length;
  const completedCount = key => new Set(safeArray(logs[key]).map(String).filter(id => habitIds.has(id))).size;
  const completion = (key) => {
    if (!totalHabits) return 0;
    const done = completedCount(key);
    return done / totalHabits * 100;
  };
  const todayPct = completion(today);
  const todayDone = completedCount(today);
  let habitAvg = 0, habitPrev = 0;
  for (let i = 1; i <= 7; i++) habitAvg += completion(addDaysISO(today, -i));
  for (let i = 8; i <= 14; i++) habitPrev += completion(addDaysISO(today, -i));
  habitAvg /= 7; habitPrev /= 7;
  renderMetricDelta('habit-delta', todayPct, habitAvg);
  set('m-habits', habitsOk ? number(todayDone) : '—');
  set('m-habits-unit', habitsOk ? `/ ${number(totalHabits)}` : '');
  set('m-habits-foot', habitsOk ? `${number(Math.round(todayPct))}% of daily habits` : 'Unable to load habits. Refresh to retry.');
  animateFill('m-habits-track', todayPct);
  set('part-habits', `${number(Math.round(habitAvg))}%`);
  animateFill('fill-habits', habitAvg);

  // ── productivity score ─────────────────────────────────────────────
  const weights = [habitAvg, goalAvg, doneShare].filter(v => v > 0);
  const score = weights.length ? Math.round(weights.reduce((a, b) => a + b, 0) / weights.length) : 0;
  const prevParts = [habitPrev, doneShare].filter(v => v > 0);
  const prevScore = prevParts.length ? Math.round(prevParts.reduce((a, b) => a + b, 0) / prevParts.length) : 0;
  const grade = score >= 90 ? 'Exceptional' : score >= 75 ? 'Strong' : score >= 60 ? 'Steady' : score >= 40 ? 'Building' : score >= 20 ? 'Starting' : 'Warming up';
  set('score-grade', grade);
  set('score-copy', scoreMessage(score, todayPct));
  animateRing(score);
  animateNumber('score-value', score);
  set('part-goals', `${number(Math.round(goalAvg))}%`);
  set('part-habits', `${number(Math.round(habitAvg))}%`);
  set('part-work', `${number(donePulse)}%`);
  animateFill('fill-goals', goalAvg);
  animateFill('fill-habits', habitAvg);
  animateFill('fill-work', doneShare);
  renderScoreDelta(score, prevScore);

  // ── habit chart (14 days) ──────────────────────────────────────────
  let habit14Avg = 0;
  for (let i = 0; i < 14; i++) habit14Avg += completion(addDaysISO(today, -i));
  renderHabitChart(today, completion, totalHabits, habit14Avg / 14, habitsOk);

  // ── heatmap ────────────────────────────────────────────────────────
  renderHeatmap(today, completion, totalHabits, habitsOk);

  // ── insights ───────────────────────────────────────────────────────
  renderInsights(habitsOk, todayDone, totalHabits);

  // ── goals list ─────────────────────────────────────────────────────
  renderGoalList(goalProgress, today);

  // ── flow ───────────────────────────────────────────────────────────
  renderFlow(allCards, boards);

  // ── finance ────────────────────────────────────────────────────────
  renderFinance();
}

function scoreMessage(score, todayPct) {
  if (score >= 75) return 'Strong output today, and the compound is working. Keep the cadence and protect the next block.';
  if (score >= 50) return `Solid rhythm. ${number(Math.round(todayPct))}% of habits handled.`;
  if (score >= 25) return 'Your score combines progress across habits, goals and work.';
  return 'Everything starts somewhere. Set one goal and complete one habit.';
}

function renderMetricDelta(id, current, baseline, unit = '') {
  const node = $(id);
  if (!node) return;
  if (baseline <= 0 || current <= 0) { node.textContent = '—'; node.className = 'metric-delta flat'; return; }
  const pct = Math.round((current - baseline) / baseline * 100);
  if (Math.abs(pct) < 1) { node.textContent = '0%'; node.className = 'metric-delta flat'; return; }
  node.innerHTML = `${pct > 0 ? ARROW_UP : ARROW_DOWN}<span>${Math.abs(pct)}%</span>`;
  node.className = `metric-delta ${pct > 0 ? 'up' : 'down'}`;
}

function renderScoreDelta(score, prev) {
  const node = $('score-delta');
  if (!node) return;
  if (prev <= 0) { node.textContent = 'vs last week, still establishing a baseline'; node.className = 'score-delta'; return; }
  const diff = score - prev;
  node.innerHTML = `${diff >= 0 ? ARROW_UP : ARROW_DOWN}<span>${Math.abs(diff)} pts vs last week</span>`;
  node.className = `score-delta ${diff >= 0 ? 'up' : 'down'}`;
}

function animateRing(score) {
  const ring = $('ring-fg');
  if (!ring) return;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  ring.setAttribute('stroke-dasharray', circumference.toFixed(2));
  requestAnimationFrame(() => {
    ring.style.strokeDashoffset = (circumference * (1 - clamp(score) / 100)).toFixed(2);
  });
}
function animateFill(id, pct) {
  const node = $(id);
  if (!node) return;
  requestAnimationFrame(() => { node.style.setProperty('--p', String(clamp(pct) / 100)); });
}
function animateNumber(id, value) {
  const node = $(id);
  if (!node) return;
  const from = lastScore;
  lastScore = value;
  const start = Date.now();
  function frame() {
    const t = Math.min(1, (Date.now() - start) / 700);
    const eased = 1 - Math.pow(1 - t, 3);
    node.textContent = number(Math.round(from + (value - from) * eased));
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

const chartSize = (wrap) => ({ W: Math.max(300, Math.round(wrap.clientWidth) || 600), H: 210 });
let lastHabitArgs = null;
function redrawCharts() {
  if (lastHabitArgs) renderHabitChart(...lastHabitArgs);
}

function renderHabitChart(today, completion, totalHabits, habitAvg, habitsOk) {
  lastHabitArgs = [today, completion, totalHabits, habitAvg, habitsOk];
  const wrap = $('habit-chart');
  set('habit-14-avg', habitsOk ? `${number(Math.round(habitAvg))}%` : '—');
  if (!habitsOk) {
    wrap.innerHTML = '<div class="chart-empty">Unable to load habit completions.<br>Refresh the page to retry.</div>';
    return;
  }
  if (!totalHabits) {
    wrap.innerHTML = '<div class="chart-empty">No habits yet.<br>Add your first habit in Goals to unlock the completion curve.</div>';
    return;
  }
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const key = addDaysISO(today, -i);
    days.push({ key, pct: completion(key) });
  }
  const { W, H } = chartSize(wrap);
  const padL = 34, padR = 18, padT = 12, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const barW = Math.min(20, plotW / days.length * 0.5);
  let grid = '', bars = '', labels = '';
  for (let level = 0; level <= 4; level++) {
    const yy = (padT + plotH - plotH * level / 4).toFixed(1);
    grid += `<line class="sv-gridline" x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}"/><text class="sv-y" x="${padL - 8}" y="${Number(yy) + 4}" text-anchor="end">${level * 25}</text>`;
  }
  const every = W < 420 ? 3 : 2;
  days.forEach((d, i) => {
    const cx = padL + (i / (days.length - 1)) * plotW;
    const bh = d.pct > 0 ? Math.max(3, plotH * d.pct / 100) : 2;
    bars += `<rect class="sv-bar${d.pct > 0 ? '' : ' empty'}" x="${(cx - barW / 2).toFixed(1)}" y="${(padT + plotH - bh).toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2"><title>${weekdayShort(d.key)} ${number(Math.round(d.pct))}% complete</title></rect>`;
    if (i % every === (days.length - 1) % every) labels += `<text class="sv-x" x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${weekdayShort(d.key)}</text>`;
  });
  wrap.innerHTML = `
    <svg class="sv-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily habit completion percentage for the last fourteen days">
      ${grid}${bars}${labels}
    </svg>`;
}

function renderHeatmap(today, completion, totalHabits, habitsOk) {
  const grid = $('heat-grid');
  if (!grid) return;
  const start = addDaysISO(today, -(16 * 7 - 1));
  const edit = (key) => {
    const pct = completion(key);
    if (!pct) return 0;
    if (pct >= 99) return 4;
    if (pct >= 66) return 3;
    if (pct >= 33) return 2;
    return 1;
  };
  let cells = '';
  let made = 0;
  for (let week = 0; week < 16; week++) {
    for (let day = 0; day < 7; day++) {
      const key = addDaysISO(start, week * 7 + day);
      if (key > today) { cells += `<span class="heat-cell level-0"></span>`; continue; }
      const level = edit(key);
      if (level > 0) made++;
      cells += `<span class="heat-cell level-${level}${key === today ? ' today' : ''}" title="${key}: ${number(Math.round(completion(key)))}% complete"></span>`;
    }
  }
  grid.innerHTML = habitsOk ? cells : `<div class="empty-sm" style="grid-column:1/-1">Unable to load habit history. Refresh to retry.</div>`;
  set('heat-extra', made ? `${number(made)} strong days` : '');
}

function renderInsights(habitsOk, todayDone, totalHabits) {
  const list = $('insight-list');
  const insights = [];
  if (habitsOk) {
    insights.push({ title: `${number(todayDone)} of ${number(totalHabits)} habits today`, text: todayDone === totalHabits && totalHabits > 0 ? 'Perfect day. Every habit checked. Bank it.' : 'Small, repeatable wins compound faster than occasional grand gestures.' });
  }

  if (!insights.length) insights.push({ title: 'Habits unavailable', text: 'Refresh to load your habit insights.' });
  list.innerHTML = insights.slice(0, 4).map((item, i) =>
    `<div class="insight-item rise" style="animation-delay:${i * 60}ms"><strong>${esc(item.title)}</strong><span>${esc(item.text)}</span></div>`
  ).join('');
}

const rupiah = value => new Intl.NumberFormat('id-ID', {style: 'currency', currency: 'IDR', maximumFractionDigits: 0}).format(value);

function renderMoneyGoals(goals, finance, loading = false) {
  const section = $('dashboard-money-goals');
  const grid = $('money-goal-cards');
  const moneyGoals = goals.filter(goal => goal?.progressSource === 'money' && goal.status !== 'archived');
  section.hidden = moneyGoals.length === 0;
  section.setAttribute('aria-busy', String(loading && moneyGoals.length > 0));
  if (!moneyGoals.length) { grid.innerHTML = ''; return; }
  const labels = {balance: 'Total balance', monthly: 'Income this month', weekly: 'Income this week'};
  grid.innerHTML = moneyGoals.map(goal => {
    const progress = LifeGoalProgress.result(goal, null, finance);
    const known = progress.pct !== null;
    const complete = known && progress.pct === 100;
    const validTarget = Number.isFinite(progress.total) && progress.total > 0;
    const target = validTarget ? rupiah(progress.total) : 'Target unavailable';
    const state = known ? complete ? 'Target reached' : `${progress.pct}% reached` : loading ? 'Loading Finance…' : 'Finance unavailable';
    const remaining = known ? complete ? 'You’ve reached your target.' : `${rupiah(Math.max(0, progress.total - progress.done))} to go` : loading ? 'Updating your progress from Finance.' : 'Refresh to load your Finance progress.';
    let deadline = 'No deadline';
    if (typeof goal.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(goal.deadline)) {
      const date = new Date(`${goal.deadline}T12:00:00Z`);
      if (Number.isFinite(date.getTime())) deadline = `Due ${new Intl.DateTimeFormat('en-US', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}).format(date)}`;
    }
    const meter = known ? `role="progressbar" aria-label="${esc(goal.title)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.pct}"` : 'aria-hidden="true"';
    return `<article class="money-goal-card${complete ? ' is-complete' : ''}">
      <div class="money-goal-top"><h3 dir="auto"><a href="#goals" data-money-goal="${esc(goal.id)}" aria-label="Open ${esc(goal.title || 'money goal')}">${esc(goal.title || 'Money goal')} <span aria-hidden="true">↗</span></a></h3><span class="money-goal-state">${state}</span></div>
      <p class="money-goal-source">${esc(labels[goal.moneyProgress?.kind] || 'Finance')}</p>
      <div class="money-goal-numbers"><strong class="money-goal-amount">${known ? esc(rupiah(progress.done)) : '—'}</strong><span class="money-goal-target">/ ${esc(target)}</span></div>
      <div class="money-goal-track" ${meter}><span style="--p:${known ? progress.pct / 100 : 0}"></span></div>
      <footer><span class="money-goal-remaining">${esc(remaining)}</span><span>${esc(deadline)}</span></footer>
    </article>`;
  }).join('');
}

function renderGoalList(goalProgress, today) {
  const wrap = $('goal-list');
  const sorted = [...goalProgress].sort((a, b) => {
    const pa = ['high', 'medium', 'low'].indexOf(a.goal.priority) >= 0 ? ['high', 'medium', 'low'].indexOf(a.goal.priority) : 1;
    const pb = ['high', 'medium', 'low'].indexOf(b.goal.priority) >= 0 ? ['high', 'medium', 'low'].indexOf(b.goal.priority) : 1;
    if (pa !== pb) return pa - pb;
    if (!a.goal.deadline && !b.goal.deadline) return a.goal.title.localeCompare(b.goal.title);
    if (!a.goal.deadline) return 1;
    if (!b.goal.deadline) return -1;
    return new Date(a.goal.deadline) - new Date(b.goal.deadline);
  }).slice(0, 4);
  if (!sorted.length) {
    wrap.innerHTML = `<div class="empty-sm">No active goals yet.<br>Set a SMART goal to start tracking real outcomes.</div>`;
    return;
  }
  wrap.innerHTML = sorted.map(({ goal, total, done, pct, unit }) => {
    let chip = '<span class="chip flat">no deadline</span>';
    if (goal.deadline) {
      const days = Math.round((new Date(goal.deadline + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
      if (days < 0) chip = `<span class="chip overdue">${Math.abs(days)}d overdue</span>`;
      else if (days === 0) chip = `<span class="chip soon">due today</span>`;
      else if (days <= 7) chip = `<span class="chip soon">${days}d left</span>`;
      else chip = `<span class="chip ok">${days}d left</span>`;
    }
    return `<div class="goal-row">
      <div class="goal-head"><span class="goal-name">${esc(goal.title)}<span class="goal-cat">${esc(goal.category || 'General')}${unit === "money" ? ` · ${done === null ? "Finance unavailable" : `${esc(rupiah(done))} / ${esc(rupiah(total))}`}` : total ? `, ${done ?? "—"}/${total} ${goal.progressSource === "habit" ? "days" : "tasks"}` : ''}</span></span><span class="goal-pct">${pct===null?"—":number(Math.round(pct))+"%"}</span></div>
      <span class="goal-track"><span class="goal-fill" data-w="${clamp(pct)}"></span></span>
      <span class="goal-meta"><span>${esc(goal.metric)}</span>${chip}</span>
    </div>`;
  }).join('');
  requestAnimationFrame(() => wrap.querySelectorAll('.goal-fill').forEach(el => { el.style.setProperty('--p', String(el.dataset.w / 100)); }));
}

function renderFlow(allCards, boards) {
  const wrap = $('flow-body');
  if (!allCards.length) {
    wrap.innerHTML = `<div class="empty-sm">No cards yet.<br>Open Kanban and add your first task to see the pipeline.</div>`;
    return;
  }
  const groups = ['Backlog', 'To Do', 'In Progress', 'To Review', 'Done'];
  const counts = groups.map(name => allCards.filter(item => {
    if (name === 'Done') return /done/i.test(item.column);
    if (name === 'To Review') return /review/i.test(item.column);
    if (name === 'In Progress') return /in prog|doing|work/i.test(item.column);
    if (name === 'To Do') return /^to do$|todo/i.test(item.column);
    return /backlog/i.test(item.column);
  }).length);
  const total = allCards.length;
  const stack = counts.map((count, i) => `<i class="fc-${i}" style="width:${(count / total * 100).toFixed(1)}%" title="${count} ${groups[i]}"></i>`).join('');
  const legend = groups.map((name, i) => counts[i] ? `<span class="flow-item"><span><i class="fc-${i}"></i>${name}</span><b>${number(counts[i])}</b></span>` : '').join('');
  const inFlight = counts[1] + counts[2] + counts[3];
  const done = counts[4];
  wrap.innerHTML = `
    <div class="flow-stack" aria-label="Card distribution">${stack}</div>
    <div class="flow-legend">${legend}</div>
    <div class="flow-stats">
      <span class="flow-stat"><small>Total cards</small><strong>${number(total)}</strong></span>
      <span class="flow-stat"><small>In flight</small><strong>${number(inFlight)}</strong></span>
      <span class="flow-stat"><small>Completed</small><strong>${number(done)}</strong></span>
      <span class="flow-stat"><small>Boards</small><strong>${number(boards.length)}</strong></span>
    </div>`;
}

function renderFinance() {
  const wrap = $('fin-body');
  const periods = readJson('daramd_periods_v1');
  const periodName = appStorage.getItem('daramd_active_period_v1') || 'Current';
  const ledger = periods?.[periodName] || readJson('daramd_v1');
  const categories = safeArray(ledger?.categories);
  const incomes = safeArray(ledger?.incomes || ledger?.income || []);
  const expenses = safeArray(ledger?.expenses);
  const income = incomes.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
  const spent = expenses.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
  const balance = income - spent;
  const byCategory = {};
  for (const exp of expenses) byCategory[exp?.categoryId] = (byCategory[exp?.categoryId] || 0) + (Number(exp?.amount) || 0);
  const top = Object.entries(byCategory)
    .map(([id, amount]) => ({ category: categories.find(c => c.id === id), amount }))
    .filter(item => item.category)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);
  if (!expenses.length && !income) {
    wrap.innerHTML = `<div class="empty-sm">No entries in this period.<br>Track a transaction in Finance to light up the spend watch.</div>`;
    return;
  }
  wrap.innerHTML = `
    <div class="fin-row"><strong class="fin-balance">${number(balance)}<span>${esc(window.lifeOsCurrency?.unit() ?? 'Toman')}</span></strong></div>
    <div class="fin-sub"><span class="fin-pill in">+${number(income)} in</span><span class="fin-pill out">−${number(spent)} out</span></div>
    <div class="fin-cats">${top.map(({ category, amount }) => {
      const pct = category.target > 0 ? clamp(amount / category.target * 100) : 100;
      const over = category.target > 0 && amount > category.target;
      return `<div class="fin-cat">
        <div class="fin-cat-head"><span>${esc(category.label)}</span><b>${over ? 'Over budget' : `${number(Math.round(pct))}% of budget`}</b></div>
        <span class="fin-cat-track"><span class="fin-cat-fill${over ? ' over' : ''}" data-w="${pct}"></span></span>
      </div>`;
    }).join('')}</div>`;
  requestAnimationFrame(() => wrap.querySelectorAll('.fin-cat-fill').forEach(el => { el.style.setProperty('--p', String(el.dataset.w / 100)); }));
}
