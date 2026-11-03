// Goals — vanilla JS, persisted through the MySQL state service.
const $ = (id) => document.getElementById(id);

const KEY = "edi_goals_v1";
const DRAFTS_KEY = "edi_goals_drafts_v1";
const DRAFT_FIELDS = ["gTitle", "gSpecific", "gCategory", "gRelevant", "gPriority", "gDeadline", "gStart", "gHabit", "gHabitName", "gHabitTarget", "gMoneyKind", "gMoneyTarget"];
const DEFAULT_CATEGORIES = ["Finance", "Self Growth"];
const STATUS_TABS = [["", "All"], ["active", "Active"], ["completed", "Completed"], ["archived", "Archived"]];

let state = {
  goals: [],
  wizardDrafts: {},
  filters: { category: "", status: "" },
  wizard: {
    draftKey: "new",
    editGoalId: null,        // null = new goal, else editing an existing one
    returnToDetail: false,   // reopen the goal's detail view after the form closes
    tasks: [],               // checklist steps while in the form
    measures: [],            // number rows while in the form
    pristine: "",            // form snapshot before any unsaved changes
  },
  detailId: null,
  view: "goals",             // "goals", or "habits" for the embedded Habit grid
};
const cal = { y: 0, m: 0, logs: {}, token: 0 };   // month shown in a habit goal's calendar
const pendingCheckins = new Set();
let wizardDraftSaveTimer = null;
let toolbarKey = "";
let habitContext = null;
let financeContext = null;
const progressResult = goal => LifeGoalProgress.result(goal, habitContext, financeContext);
async function refreshFinance() {
  if (!state.goals.some(g => g.progressSource === "money")) { financeContext = null; return; }
  try { financeContext = await LifeGoalProgress.loadFinance(); } catch { financeContext = null; }
  render();
  const goal = state.goals.find(g => g.id === state.detailId);
  if (goal) { renderDetailProgress(goal); renderDetailMeta(goal); }
}

// ── Storage ──────────────────────────────────────────────────────────────────
function load() {
  try {
    const raw = appStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Goals saved without a checklist would otherwise break rendering.
      if (Array.isArray(parsed.goals)) state.goals = parsed.goals.map(goal => ({...goal, tasks: Array.isArray(goal.tasks) ? goal.tasks : [], measures: goalMeasures(goal)}));
    }
    const drafts = appStorage.getItem(DRAFTS_KEY);
    if (drafts) {
      const parsedDrafts = JSON.parse(drafts);
      if (parsedDrafts && typeof parsedDrafts === "object" && !Array.isArray(parsedDrafts)) {
        state.wizardDrafts = parsedDrafts;
      }
    }
  } catch (e) {
    console.error("Failed to load goals:", e);
    showToast("Couldn't read saved goals", "error");
  }
}

function save() {
  try {
    appStorage.setItem(KEY, JSON.stringify({...JSON.parse(appStorage.getItem(KEY) || "{}"), goals: state.goals }));
  } catch (e) {
    console.error("Failed to save goals:", e);
    showToast("Unable to save goals", "error");
  }
}

function saveDrafts() {
  try { appStorage.setItem(DRAFTS_KEY, JSON.stringify(state.wizardDrafts)); }
  catch (e) { console.error("Failed to save draft:", e); }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
const escapeHtml = globalThis.lifeOsHtml.escapeHtml;

function uid() {
  return crypto.randomUUID();
}

function goalMeasures(goal) {
  if (Array.isArray(goal.measures)) return goal.measures;
  return goal.metric || goal.target != null || goal.unit
    ? [{id: uid(), metric: goal.metric || '', target: goal.target ?? null, unit: goal.unit || '', current: null}]
    : [];
}

function blankMeasure() {
  return {id: uid(), metric: '', target: null, unit: '', current: null};
}

function fmtNumber(value) {
  return Number(value).toLocaleString(undefined, {maximumFractionDigits: 2});
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function todayISO() {
  // Habit logs are dated in the same timezone, so a new goal starts on the same day.
  try { return LifeGoalProgress.today(); } catch { /* fall back to the device date */ }
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function daysUntil(iso) {
  if (!iso) return null;
  const target = new Date(iso + "T00:00:00");
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const diff = Math.round((target - now) / (1000 * 60 * 60 * 24));
  return Number.isFinite(diff) ? diff : null;
}

function formatDate(iso, {short = false} = {}) {
  if (!iso) return "No deadline";
  const date = new Date(iso + "T00:00:00");
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(short && sameYear ? {} : {year: "numeric"}),
  });
}

function calcProgress(goal) { return progressResult(goal).pct; }
function isCompleted(goal) { return progressResult(goal).pct === 100; }

function effectiveStatus(goal) {
  if (goal.status === "archived") return "archived";
  if (isCompleted(goal)) return "completed";
  return "active";
}

// What a goal's deadline means right now, in plain words.
function deadlineInfo(goal) {
  const status = effectiveStatus(goal);
  if (status === "completed") return {text: "✓ Completed", tone: "done"};
  if (status === "archived") return {text: "Archived", tone: "none"};
  if (!goal.deadline) return {text: "No deadline", tone: "none"};
  const d = daysUntil(goal.deadline);
  const full = formatDate(goal.deadline);
  if (d === null) return {text: full, tone: "", full};
  if (d < 0) return {text: `${plural(-d, "day")} overdue`, tone: "overdue", full};
  if (d === 0) return {text: "Due today", tone: "soon", full};
  if (d === 1) return {text: "Due tomorrow", tone: "soon", full};
  if (d <= 30) return {text: `${d} days left`, tone: d <= 7 ? "soon" : "", full};
  return {text: `Due ${formatDate(goal.deadline, {short: true})}`, tone: "", full};
}

// One short line that says how far along a goal is.
function progressCaption(goal) {
  const p = progressResult(goal);
  if (p.source === "money") {
    if (p.done === null) return "Finance unavailable";
    const rupiah = value => new Intl.NumberFormat("id-ID", {style:"currency", currency:"IDR", maximumFractionDigits:0}).format(value);
    const label = {balance:"Total balance", monthly:"Income this month", weekly:"Income this week"}[goal.moneyProgress?.kind] || "Finance";
    return `${label}: ${rupiah(p.done)} / ${rupiah(p.total)}`;
  }
  if (p.source === "habit") return p.pct === null ? "Habit progress unavailable" : `${p.done} of ${p.total} days`;
  if (p.source === "measure") {
    const measures = goalMeasures(goal).filter(m => Number(m.target) > 0);
    if (!measures.length) return "No target set";
    if (measures.length === 1) {
      const m = measures[0];
      return `${fmtNumber(m.current ?? 0)} of ${fmtNumber(m.target)}${m.unit ? " " + m.unit : ""}`;
    }
    return `${measures.length} numbers tracked`;
  }
  return p.total ? `${p.done} of ${plural(p.total, "step")}` : "No steps yet";
}

function showsMeasures(goal) {
  return goal.progressSource === "measure" || (!goal.progressSource && goalMeasures(goal).length > 0);
}

function applyTheme() {
  try {
    document.documentElement.dataset.theme = appStorage.getItem("edi_goals_theme") ||
      (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  } catch (e) {
    document.documentElement.dataset.theme = "dark";
  }
}

// ── Habits: check-ins happen here, the grid is the Habittify page embedded ───
const HABIT_API = "/habittify/api.php";
const pad2 = (n) => String(n).padStart(2, "0");
// Check-ins use the app-wide calendar day, the same one goal progress counts up to.
const habitToday = () => LifeGoalProgress.today();

async function habitRequest(route, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = await appStorage.csrfToken();
  }
  const response = await fetch(`${HABIT_API}?route=${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store", redirect: "error" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

function logHas(logs, habitId, iso) {
  return (logs?.[iso] || []).map(String).includes(String(habitId));
}

function applyLog(logs, habitId, iso, done) {
  const ids = new Set((logs[iso] || []).map(String));
  if (done) ids.add(String(habitId)); else ids.delete(String(habitId));
  logs[iso] = [...ids];
}

const habitDone = (habitId, iso = habitToday()) => logHas(habitContext?.logs, habitId, iso);

// A habit goal only counts check-ins between its start and due dates.
function canCheckIn(goal) {
  if (effectiveStatus(goal) !== "active" || goal.progressSource !== "habit" || !goal.habitProgress?.habitId || !habitContext) return false;
  const today = habitToday();
  return (!goal.startDate || goal.startDate <= today) && (!goal.deadline || today <= goal.deadline);
}

async function setHabitDone(habitId, iso, done) {
  const key = `${habitId}|${iso}`;
  if (pendingCheckins.has(key) || !habitContext) return;
  pendingCheckins.add(key);
  const finishedBefore = new Set(state.goals.filter(isCompleted).map(g => g.id));
  const apply = (value) => {
    applyLog(habitContext.logs, habitId, iso, value);
    applyLog(cal.logs, habitId, iso, value);
  };
  apply(done);
  renderHabitUI();
  try {
    await habitRequest("logs/toggle", { method: "POST", body: { habit_id: Number(habitId), date: iso, done } });
    if (state.goals.some(g => isCompleted(g) && !finishedBefore.has(g.id))) showToast("Goal complete — nice work!", "success");
  } catch (error) {
    apply(!done);
    renderHabitUI();
    showToast(error.message, "error");
  } finally {
    pendingCheckins.delete(key);
  }
}

async function refreshHabitContext() {
  try { habitContext = await LifeGoalProgress.load(state.goals, true); } catch (e) { habitContext = null; showToast(e.message, "error"); }
}

// Redraw everything a check-in can change.
function renderHabitUI() {
  render();
  const goal = state.goals.find(g => g.id === state.detailId);
  if (goal) renderDetailProgress(goal);
}

function renderTodayStrip() {
  const strip = $("todayStrip");
  // Only the habits that are due today (plus any already ticked), by each habit's own schedule.
  const dueDay = habitToday();
  const habits = (habitContext?.habits || []).filter(h => HabitRepeat.isDue(h, dueDay) || habitDone(h.id, dueDay));
  strip.hidden = !habitContext || (!habits.length && !state.goals.length);
  if (strip.hidden) return;
  const today = habitToday();
  const done = habits.filter(h => habitDone(h.id, today)).length;
  strip.classList.toggle("is-complete", habits.length > 0 && done === habits.length);
  $("todayCount").textContent = !habits.length ? "" : done === habits.length ? "All done today" : `${done} of ${habits.length} done`;
  const goalsByHabit = new Map();
  for (const g of state.goals) {
    if (g.progressSource === "habit" && g.habitProgress?.habitId) {
      const key = String(g.habitProgress.habitId);
      goalsByHabit.set(key, [...(goalsByHabit.get(key) || []), g.title]);
    }
  }
  $("todayChips").innerHTML = habits.length
    ? habits.map(h => {
        const on = habitDone(h.id, today);
        const goals = goalsByHabit.get(String(h.id));
        return `<button type="button" class="habit-chip" data-habit="${escapeHtml(h.id)}" aria-pressed="${on}"${goals ? ` title="${escapeHtml("Goal: " + goals.join(", "))}"` : ""}><span class="habit-chip-box" aria-hidden="true"></span><span dir="auto">${escapeHtml(h.name)}</span></button>`;
      }).join("")
    : `<p class="today-empty">${habitContext?.habits?.length ? "Nothing is due today." : "Small things you repeat. Add one and check it off here."}</p>`;
}

// ── Page rendering ───────────────────────────────────────────────────────────
function usedCategories() {
  return [...new Set(state.goals.map(g => g.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function suggestedCategories() {
  return [...new Set([...DEFAULT_CATEGORIES, ...usedCategories()])].sort((a, b) => a.localeCompare(b));
}

function renderIntro() {
  const el = $("pageIntro");
  if (state.view === "habits") {
    el.textContent = "Your monthly rhythm, habit by habit.";
    return;
  }
  if (!state.goals.length) {
    el.textContent = "Turn your plans into steady progress.";
    return;
  }
  const active = state.goals.filter(g => effectiveStatus(g) === "active");
  if (!active.length) {
    el.textContent = "Everything is done. Ready for a new goal?";
    return;
  }
  const known = active.map(calcProgress).filter(p => p !== null);
  const avg = known.length ? Math.round(known.reduce((sum, p) => sum + p, 0) / known.length) : null;
  const overdue = active.filter(g => deadlineInfo(g).tone === "overdue").length;
  const parts = [`${active.length} active`];
  if (avg !== null) parts.push(`${avg}% average progress`);
  if (overdue) parts.push(`<span class="intro-alert">${overdue} overdue</span>`);
  el.innerHTML = parts.join(" · ");
}

function renderToolbar() {
  const toolbar = $("toolbar");
  toolbar.hidden = !state.goals.length;
  if (!state.goals.length) return;

  const counts = {"": state.goals.length, active: 0, completed: 0, archived: 0};
  state.goals.forEach(g => { counts[effectiveStatus(g)] += 1; });
  const categories = usedCategories();
  if (state.filters.category && !categories.includes(state.filters.category)) state.filters.category = "";
  if (state.filters.status === "archived" && !counts.archived) state.filters.status = "";

  // Rebuilding an open dropdown would close it, so only touch the DOM on change.
  const key = JSON.stringify([counts, categories, state.filters]);
  if (key === toolbarKey) return;
  toolbarKey = key;

  $("statusFilter").innerHTML = STATUS_TABS
    .filter(([value]) => value !== "archived" || counts.archived)
    .map(([value, label]) => `<button type="button" class="seg-btn" data-status="${value}" aria-pressed="${state.filters.status === value}">${label}<span class="seg-count">${counts[value]}</span></button>`)
    .join("");

  const select = $("categoryFilter");
  select.hidden = categories.length < 2;
  select.innerHTML = `<option value="">All categories</option>` +
    categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  select.value = state.filters.category;
}

function visibleGoals() {
  const { category, status } = state.filters;
  const rank = {active: 0, completed: 1, archived: 2};
  const dueAt = g => (g.deadline ? Date.parse(g.deadline) : NaN) || Infinity;
  // Active goals come first, soonest deadline on top; finished ones sink to the bottom.
  return state.goals
    .map((goal, index) => ({goal, index, status: effectiveStatus(goal)}))
    .filter(item => (!category || item.goal.category === category) && (!status || item.status === status))
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.status === "active" ? dueAt(a.goal) - dueAt(b.goal) : 0) || a.index - b.index)
    .map(item => item.goal);
}

function renderGoals() {
  const main = $("goalsMain");
  const empty = $("emptyState");

  if (!state.goals.length) {
    main.innerHTML = "";
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  const list = visibleGoals();
  if (!list.length) {
    main.innerHTML = `<div class="no-match"><p>No goals match this filter.</p><button type="button" class="btn-ghost" id="clearFilters">Show all goals</button></div>`;
    return;
  }
  main.innerHTML = list.map(goalCardHTML).join("");
}

// A card answers three questions: what is it, how far along, and when is it due.
function goalCardHTML(g) {
  const status = effectiveStatus(g);
  const progress = calcProgress(g);
  const due = deadlineInfo(g);
  const title = g.title || "Untitled goal";
  const caption = [g.category, progressCaption(g)].filter(Boolean).map(escapeHtml).join(" · ");
  const flag = g.priority === "high" && status === "active" ? `<span class="goal-flag">High priority</span>` : "";
  let checkin = "";
  if (canCheckIn(g)) {
    const done = habitDone(g.habitProgress.habitId);
    checkin = `<button type="button" class="habit-checkin" data-checkin="${escapeHtml(g.habitProgress.habitId)}" aria-pressed="${done}" aria-label="Check in today: ${escapeHtml(title)}">${done ? "Done today" : "Check in"}</button>`;
  }
  return `
    <article class="goal-card is-${status}" data-id="${escapeHtml(g.id)}">
      <div class="goal-card-top">
        <h3 dir="auto"><button type="button" class="goal-open">${escapeHtml(title)}</button></h3>
        <strong class="goal-card-pct">${progress === null ? "—" : progress + "%"}</strong>
      </div>
      <p class="goal-card-caption">${caption}</p>
      <div class="progress-track" role="progressbar" aria-label="Goal progress" aria-valuemin="0" aria-valuemax="100" ${progress === null ? 'aria-valuetext="Unavailable"' : `aria-valuenow="${progress}"`}><div class="progress-fill" style="width:${progress ?? 0}%"></div></div>
      <div class="goal-card-foot">
        <span class="goal-card-when"><span class="deadline is-${due.tone || "plain"}"${due.full ? ` title="${escapeHtml(due.full)}"` : ""}>${escapeHtml(due.text)}</span>${flag}</span>
        ${checkin}
      </div>
    </article>
  `;
}

function render() {
  renderIntro();
  renderTodayStrip();
  renderToolbar();
  renderGoals();
}

// ── Goal form (create / edit) ────────────────────────────────────────────────
const sourceOf = () => document.querySelector('input[name="progressSource"]:checked')?.value || "checklist";
const setSource = (value) => {
  const radio = document.querySelector(`input[name="progressSource"][value="${value}"]`) || document.querySelector('input[name="progressSource"][value="checklist"]');
  radio.checked = true;
};

function showSourcePanel() {
  const source = sourceOf();
  document.querySelectorAll(".source-panel").forEach(panel => { panel.hidden = panel.dataset.source !== source; });
  $("newHabitField").hidden = $("gHabit").value !== "new";
}

function readWizardMeasures() {
  return [...$("wizardMeasures").querySelectorAll(".measure-editor")].map(row => {
    const field = name => row.querySelector(`[data-measure="${name}"]`).value;
    const number = name => (field(name) === "" ? null : Number(field(name)));
    return {id: row.dataset.id, metric: field("metric").trim(), target: number("target"), unit: field("unit").trim(), current: number("current")};
  });
}

function renderWizardMeasures() {
  const container = $("wizardMeasures");
  container.replaceChildren();
  const removable = state.wizard.measures.length > 1;
  state.wizard.measures.forEach((measure, index) => {
    const row = document.createElement("div");
    row.className = "measure-editor";
    row.dataset.id = measure.id || uid();
    row.innerHTML = `
      <label class="field measure-name"><span>What are you measuring?</span><input class="input" data-measure="metric" maxlength="120" placeholder="e.g. Books read" autocomplete="off"></label>
      <label class="field"><span>Now</span><input class="input" data-measure="current" type="number" step="any" min="0" placeholder="0"></label>
      <label class="field"><span>Target</span><input class="input" data-measure="target" type="number" step="any" min="0" placeholder="12"></label>
      <label class="field"><span>Unit</span><input class="input" data-measure="unit" maxlength="20" placeholder="books" autocomplete="off"></label>
      ${removable ? `<button type="button" class="icon-btn measure-remove" aria-label="Remove number ${index + 1}" title="Remove">×</button>` : ""}`;
    for (const key of ["metric", "target", "unit", "current"]) row.querySelector(`[data-measure="${key}"]`).value = measure[key] ?? "";
    row.querySelector(".measure-remove")?.addEventListener("click", () => {
      state.wizard.measures = readWizardMeasures().filter(item => item.id !== row.dataset.id);
      renderWizardMeasures();
      syncDraft();
    });
    container.append(row);
  });
}

function renderWizardTasks() {
  const ul = $("taskPreview");
  const tasks = state.wizard.tasks;
  ul.innerHTML = tasks.map((t, i) => `
    <li class="task-item" data-task-index="${i}">
      <input class="input task-edit-input" data-i="${i}" aria-label="Step ${i + 1}" maxlength="150" value="${escapeHtml(t.title)}">
      <button type="button" class="task-drag" draggable="true" data-drag-index="${i}" aria-label="Drag step ${i + 1} to reorder" title="Drag to reorder">⠿</button>
      <span class="task-order-actions">
        <button type="button" data-action="up" data-i="${i}" aria-label="Move step ${i + 1} up" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" data-action="down" data-i="${i}" aria-label="Move step ${i + 1} down" ${i === tasks.length - 1 ? "disabled" : ""}>↓</button>
      </span>
      <button type="button" class="task-remove" data-action="remove" data-i="${i}" aria-label="Remove step ${i + 1}" title="Remove">×</button>
    </li>`).join("");
  ul.querySelectorAll(".task-edit-input").forEach((input) => {
    input.addEventListener("input", () => {
      tasks[Number(input.dataset.i)].title = input.value;
      syncDraft();
    });
  });
  ul.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const i = Number(button.dataset.i);
      const action = button.dataset.action;
      if (action === "remove") tasks.splice(i, 1);
      else {
        const to = action === "up" ? i - 1 : i + 1;
        [tasks[i], tasks[to]] = [tasks[to], tasks[i]];
      }
      renderWizardTasks();
      syncDraft();
    });
  });
  enableTaskDrag(ul, tasks, () => {
    renderWizardTasks();
    syncDraft();
  });
}

function addWizardTask() {
  const input = $("taskTitle");
  const title = input.value.trim();
  if (!title) return;
  state.wizard.tasks.push({ id: uid(), title, done: false });
  input.value = "";
  clearWizardError();
  renderWizardTasks();
  syncDraft();
  input.focus();
}

function fillHabitOptions(editGoal) {
  const select = $("gHabit");
  select.replaceChildren(new Option("New habit — create it for me", "new"));
  for (const h of habitContext?.habits || []) select.add(new Option(h.name, String(h.id)));
  const linked = editGoal?.habitProgress;
  if (linked && ![...select.options].some(o => o.value === String(linked.habitId))) {
    select.add(new Option((linked.habitName || "Habit") + " (archived)", String(linked.habitId)));
  }
}

// Everything the form holds, so unsaved changes can be told apart from a untouched form.
function formSnapshot() {
  return JSON.stringify({
    fields: Object.fromEntries(DRAFT_FIELDS.map(field => [field, $(field).value])),
    source: sourceOf(),
    tasks: state.wizard.tasks.map(t => [t.title, !!t.done]),
    measures: readWizardMeasures().map(({id, ...rest}) => rest),
  });
}

function openWizard(editGoalId = null, {returnToDetail = false} = {}) {
  const editGoal = state.goals.find(g => g.id === editGoalId);
  const draftKey = editGoal ? editGoalId : "new";
  state.wizard = {draftKey, editGoalId: editGoal ? editGoalId : null, returnToDetail, tasks: [], measures: [], pristine: ""};

  $("wizardForm").reset();
  fillHabitOptions(editGoal);
  $("goalId").value = editGoal ? editGoalId : "";
  $("wizardTitle").textContent = editGoal ? "Edit goal" : "New goal";
  $("wizardSubmit").textContent = editGoal ? "Save changes" : "Create goal";

  // Start from the saved goal (or sensible defaults)…
  if (editGoal) {
    setSource(editGoal.progressSource || "checklist");
    $("gMoneyKind").value = editGoal.moneyProgress?.kind || "balance";
    $("gMoneyTarget").value = editGoal.moneyProgress?.target ?? "";
    $("gHabit").value = editGoal.habitProgress?.habitId ?? "new";
    $("gHabitTarget").value = editGoal.habitProgress?.targetDays || 24;
    $("gTitle").value = editGoal.title || "";
    $("gSpecific").value = editGoal.specific || "";
    $("gCategory").value = editGoal.category || "";
    $("gRelevant").value = editGoal.relevant || "";
    $("gPriority").value = editGoal.priority || "medium";
    $("gDeadline").value = editGoal.deadline || "";
    $("gStart").value = editGoal.startDate || "";
    state.wizard.tasks = editGoal.tasks.map(t => ({ ...t }));
    state.wizard.measures = goalMeasures(editGoal).map(m => ({ ...m }));
  } else {
    setSource("checklist");
    $("gStart").value = todayISO();
  }
  if (!state.wizard.measures.length) state.wizard.measures.push(blankMeasure());
  renderWizardMeasures();
  state.wizard.pristine = formSnapshot();

  // …then lay any unsaved draft over it.
  const draft = state.wizardDrafts[draftKey];
  if (draft) {
    for (const field of DRAFT_FIELDS) {
      if (Object.hasOwn(draft.fields || {}, field)) $(field).value = draft.fields[field];
    }
    setSource(draft.fields?.gProgressSource || sourceOf());
    state.wizard.tasks = (draft.tasks || []).map(t => ({ ...t }));
    state.wizard.measures = (draft.measures || []).map(m => ({ ...m }));
    if (!state.wizard.measures.length) state.wizard.measures.push(blankMeasure());
    renderWizardMeasures();
  }
  if (!$("gHabit").value) $("gHabit").value = "new";
  $("draftNote").hidden = !draft;

  $("categoryList").innerHTML = suggestedCategories().map(c => `<option value="${escapeHtml(c)}">`).join("");
  $("moreDetails").open = !!($("gSpecific").value || $("gRelevant").value || $("gPriority").value !== "medium");
  showSourcePanel();
  renderWizardTasks();
  clearWizardError();
  if (!$("wizardModal").open) $("wizardModal").showModal();
  setTimeout(() => $("gTitle").focus(), 60);
}

// Unsaved changes are kept as a draft; an untouched form leaves nothing behind.
function syncDraft({ immediate = false } = {}) {
  const { draftKey, pristine } = state.wizard;
  if (!draftKey) return;
  if (formSnapshot() === pristine) delete state.wizardDrafts[draftKey];
  else {
    state.wizardDrafts[draftKey] = {
      fields: {...Object.fromEntries(DRAFT_FIELDS.map(field => [field, $(field).value])), gProgressSource: sourceOf()},
      tasks: state.wizard.tasks.map(t => ({ ...t })),
      measures: readWizardMeasures(),
    };
  }
  clearTimeout(wizardDraftSaveTimer);
  if (immediate) { wizardDraftSaveTimer = null; saveDrafts(); return; }
  wizardDraftSaveTimer = setTimeout(() => { wizardDraftSaveTimer = null; saveDrafts(); }, 250);
}

function closeWizard({ keepDraft = true } = {}) {
  if (keepDraft) syncDraft({ immediate: true });
  const { returnToDetail, editGoalId } = state.wizard;
  $("wizardModal").close();
  if (returnToDetail && editGoalId) openDetail(editGoalId);
}

function discardDraft() {
  const { editGoalId, returnToDetail, draftKey } = state.wizard;
  delete state.wizardDrafts[draftKey];
  saveDrafts();
  openWizard(editGoalId, { returnToDetail });
}

function setWizardError(message, focusEl) {
  const el = $("wizardError");
  el.textContent = message;
  el.hidden = false;
  if (focusEl) {
    if (focusEl.closest("details")) focusEl.closest("details").open = true;
    focusEl.focus();
  }
}

function clearWizardError() {
  const el = $("wizardError");
  el.textContent = "";
  el.hidden = true;
}

// Returns the first problem as [message, field to focus], or null when the form is fine.
function wizardProblem() {
  const source = sourceOf();
  if (!$("gTitle").value.trim()) return ["Give your goal a name.", $("gTitle")];
  if (source === "measure") {
    const bad = [...$("wizardMeasures").querySelectorAll("input")].find(input => !input.checkValidity());
    if (bad) return ["Use numbers that are 0 or more.", bad];
    const rows = readWizardMeasures();
    const unnamed = rows.findIndex(m => !m.metric && (m.target != null || m.current != null || m.unit));
    if (unnamed >= 0) return ["Give each number a name.", $("wizardMeasures").querySelectorAll('[data-measure="metric"]')[unnamed]];
    if (!rows.some(m => m.metric && Number(m.target) > 0)) return ["Add a name and a target above 0.", $("wizardMeasures").querySelector('[data-measure="metric"]')];
  }
  if (source === "money") {
    const target = Number($("gMoneyTarget").value);
    if (!Number.isSafeInteger(target) || target <= 0) return ["Enter a target amount above 0.", $("gMoneyTarget")];
    if ($("gMoneyKind").value === "balance" && !$("gDeadline").value) return ["Set a due date for your balance target.", $("gDeadline")];
  }
  if (source === "habit") {
    if (!$("gHabit").value) return ["Choose a habit, or let us create a new one.", $("gHabit")];
    const target = Number($("gHabitTarget").value);
    if (!Number.isInteger(target) || target < 1) return ["Enter how many days you want to complete.", $("gHabitTarget")];
    const start = $("gStart").value, end = $("gDeadline").value;
    if (!end) return ["Set a due date so we know which days to count.", $("gDeadline")];
    if (!start || start > end) return ["The start date must be on or before the due date.", $("gStart")];
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
    if (target > days) return [`Only ${plural(days, "day")} fit between the start and due dates. Lower the target or move the due date.`, $("gDeadline")];
  }
  return null;
}

// The habit a goal counts: an existing one, or a new one named after the goal.
async function resolveHabitLink() {
  const targetDays = Number($("gHabitTarget").value);
  const choice = $("gHabit").value;
  if (choice !== "new") {
    return { habitId: choice, habitName: $("gHabit").selectedOptions[0].textContent.replace(/ \(archived\)$/, ""), targetDays };
  }
  const name = ($("gHabitName").value.trim() || $("gTitle").value.trim()).slice(0, 80);
  // Habit categories must exist first; reuse the goal's category so the two stay one list.
  let category = $("gCategory").value.trim();
  if (category) {
    try {
      const { categories = [] } = await habitRequest("categories");
      if (!categories.some(c => c.name === category)) await habitRequest("categories", { method: "POST", body: { name: category } });
    } catch { category = ""; }
  }
  const { habit } = await habitRequest("habits", { method: "POST", body: { name, category, color: "#64748b" } });
  return { habitId: String(habit.id), habitName: habit.name, targetDays };
}

async function handleWizardSubmit(e) {
  e.preventDefault();
  if (state.wizard.saving) return;
  const problem = wizardProblem();
  if (problem) { setWizardError(...problem); return; }

  const id = $("goalId").value || uid();
  const source = sourceOf();
  let habitProgress = null;
  if (source === "habit") {
    state.wizard.saving = true;
    $("wizardSubmit").disabled = true;
    try { habitProgress = await resolveHabitLink(); }
    catch (error) { setWizardError(error.message || "Couldn't create the habit. Try again."); return; }
    finally { state.wizard.saving = false; $("wizardSubmit").disabled = false; }
  }
  const existing = state.goals.find((g) => g.id === id);
  // Numbers only drive progress for "Numbers" goals; older goals keep theirs untouched.
  const measures = source === "measure"
    ? readWizardMeasures().filter(measure => measure.metric)
    : existing ? goalMeasures(existing) : [];
  const data = {
    id,
    progressSource: source,
    habitProgress,
    moneyProgress: source === "money" ? {kind: $("gMoneyKind").value, target: Number($("gMoneyTarget").value)} : null,
    title: $("gTitle").value.trim(),
    specific: $("gSpecific").value.trim(),
    category: $("gCategory").value.trim(),
    measures,
    metric: measures[0]?.metric || "",
    target: measures[0]?.target ?? null,
    unit: measures[0]?.unit || "",
    relevant: $("gRelevant").value.trim(),
    priority: $("gPriority").value,
    deadline: $("gDeadline").value || null,
    startDate: $("gStart").value || null,
    notes: existing?.notes || "",
    status: existing?.status || "active",
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
    tasks: state.wizard.tasks.filter(t => t.title.trim()).map((t) => ({ ...t, title: t.title.trim() })),
  };

  if (existing) {
    Object.assign(existing, data);
    showToast("Goal updated", "success");
  } else {
    state.goals.push(data);
    showToast("Goal created", "success");
  }
  save();
  refreshHabitContext().then(render);
  refreshFinance();
  render();
  delete state.wizardDrafts[state.wizard.draftKey];
  clearTimeout(wizardDraftSaveTimer);
  wizardDraftSaveTimer = null;
  saveDrafts();
  closeWizard({ keepDraft: false });
}

// ── Drag to reorder (shared by the form and the detail view) ─────────────────
function enableTaskDrag(list, tasks, onReorder) {
  let from = null;
  const clearDropMarks = () => {
    list.querySelectorAll(".drop-before, .drop-after").forEach((row) => {
      row.classList.remove("drop-before", "drop-after");
    });
  };
  list.querySelectorAll("[data-drag-index]").forEach((handle) => {
    handle.addEventListener("dragstart", (event) => {
      from = Number(handle.dataset.dragIndex);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(from));
    });
    handle.addEventListener("dragend", () => {
      from = null;
      clearDropMarks();
    });
  });
  list.querySelectorAll("[data-task-index]").forEach((row) => {
    row.addEventListener("dragover", (event) => {
      if (from === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      clearDropMarks();
      const before = event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2;
      row.classList.add(before ? "drop-before" : "drop-after");
    });
    row.addEventListener("drop", (event) => {
      if (from === null) return;
      event.preventDefault();
      const target = Number(row.dataset.taskIndex);
      const before = event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2;
      let to = target + (before ? 0 : 1);
      if (from < to) to--;
      clearDropMarks();
      if (from !== to) {
        tasks.splice(to, 0, tasks.splice(from, 1)[0]);
        onReorder();
      }
      from = null;
    });
  });
}

// ── Detail view ──────────────────────────────────────────────────────────────
function openDetail(id) {
  const goal = state.goals.find((g) => g.id === id);
  if (!goal) return;
  state.detailId = id;
  $("detailTitle").textContent = goal.title || "Untitled goal";
  renderDetailMeta(goal);
  renderDetailAbout(goal);
  renderDetailMeasures(goal);
  renderDetailTasks(goal);
  renderDetailProgress(goal);
  $("goalNotes").value = goal.notes || "";
  if (goal.progressSource === "habit") {
    const [y, m] = habitToday().split("-").map(Number);
    Object.assign(cal, { y, m: m - 1, logs: {} });
    loadCalendarMonth(goal);
  }
  if (!$("detailModal").open) $("detailModal").showModal();
}

function closeDetail() {
  $("detailModal").close();
}

function renderDetailMeta(g) {
  const due = deadlineInfo(g);
  const parts = [];
  if (g.category) parts.push(escapeHtml(g.category));
  if (effectiveStatus(g) === "active" && g.deadline) {
    parts.push(`Due ${escapeHtml(formatDate(g.deadline))}`);
    const d = daysUntil(g.deadline);
    if (d !== null && d <= 30) parts.push(`<span class="is-${due.tone || "plain"}">${d < 0 ? plural(-d, "day") + " overdue" : d === 0 ? "today" : d === 1 ? "tomorrow" : d + " days left"}</span>`);
  } else {
    parts.push(`<span class="is-${due.tone || "plain"}">${escapeHtml(due.text.replace("✓ ", ""))}</span>`);
  }
  if (g.priority === "high") parts.push("High priority");
  else if (g.priority === "low") parts.push("Low priority");
  $("detailMeta").innerHTML = parts.join(" · ");
}

function renderDetailAbout(g) {
  const rows = [["Description", g.specific], ["Why it matters", g.relevant]].filter(([, value]) => value);
  const about = $("detailAbout");
  about.hidden = !rows.length;
  about.innerHTML = rows.map(([label, value]) => `<dt>${label}</dt><dd dir="auto">${escapeHtml(value)}</dd>`).join("");
}

function renderDetailMeasures(g) {
  const container = $("detailMeasures");
  container.replaceChildren();
  const measures = showsMeasures(g) ? goalMeasures(g) : [];
  container.hidden = !measures.length;
  if (!measures.length) return;
  const heading = document.createElement("h3");
  heading.textContent = "Numbers";
  container.append(heading);
  measures.forEach((measure, index) => {
    const name = measure.metric || `Number ${index + 1}`;
    const row = document.createElement("div");
    row.className = "measure-result";
    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = name;
    const target = document.createElement("small");
    target.textContent = measure.target != null ? `Target: ${fmtNumber(measure.target)}${measure.unit ? " " + measure.unit : ""}` : "No target";
    info.append(title, target);
    const label = document.createElement("label");
    label.className = "measure-now";
    const caption = document.createElement("span");
    caption.textContent = "Now";
    const input = document.createElement("input");
    input.className = "input";
    input.type = "number";
    input.min = "0";
    input.step = "any";
    input.placeholder = "0";
    input.value = measure.current ?? "";
    input.setAttribute("aria-label", `Current value for ${name}`);
    input.addEventListener("change", () => {
      if (!input.checkValidity()) { input.reportValidity(); return; }
      const before = isCompleted(g);
      measures[index].current = input.value === "" ? null : Number(input.value);
      g.measures = measures;
      g.updatedAt = Date.now();
      save();
      render();
      renderDetailProgress(g);
      if (!before && isCompleted(g)) showToast("Goal reached — nice work!", "success");
    });
    label.append(caption, input);
    row.append(info, label);
    container.append(row);
  });
}

function renderDetailProgress(g) {
  const p = progressResult(g);
  $("progressLabel").textContent = p.pct === null ? "—" : p.pct + "%";
  $("progressCount").textContent = progressCaption(g);
  $("progressFill").style.width = (p.pct ?? 0) + "%";
  $("detailTaskSection").hidden = !!g.progressSource && g.progressSource !== "checklist";
  renderHabitPanel(g, p);
}

// A habit goal is checked off right here: today's button, a month calendar, and milestones.
function renderHabitPanel(g, p = progressResult(g)) {
  const linked = g.progressSource === "habit" && g.habitProgress?.habitId;
  $("habitPanel").hidden = !linked;
  if (!linked) return;
  const habitId = g.habitProgress.habitId;
  const done = habitDone(habitId);
  $("habitName").textContent = g.habitProgress.habitName || "Daily habit";
  $("habitTodayLabel").textContent = !habitContext ? "Habit data unavailable" : done ? "Checked in today" : "Not checked in yet today";
  const button = $("detailCheckin");
  button.hidden = !habitContext;
  button.textContent = done ? "Done today" : "Check in today";
  button.setAttribute("aria-pressed", String(done));
  $("habitMilestones").innerHTML = [...new Set([.25, .5, .75, 1].map(n => Math.ceil((p.total || 0) * n)))].filter(n => n > 0).map(n => {
    const reached = p.done !== null && p.done >= n;
    return `<span class="${reached ? "reached" : ""}">${reached ? "✓ " : ""}${n} days</span>`;
  }).join("");
  renderCalendar(g);
}

async function loadCalendarMonth(g) {
  const token = ++cal.token;
  const start = `${cal.y}-${pad2(cal.m + 1)}-01`;
  const end = `${cal.y}-${pad2(cal.m + 1)}-${pad2(new Date(cal.y, cal.m + 1, 0).getDate())}`;
  renderCalendar(g);
  try {
    const data = await habitRequest(`logs&start=${start}&end=${end}`);
    if (token !== cal.token) return;
    cal.logs = data.logs || {};
  } catch (error) {
    if (token === cal.token) showToast(error.message, "error");
  }
  renderCalendar(g);
}

function renderCalendar(g) {
  const habitId = g.habitProgress?.habitId;
  if (!habitId) return;
  const first = new Date(cal.y, cal.m, 1);
  const length = new Date(cal.y, cal.m + 1, 0).getDate();
  const today = habitToday();
  const [todayY, todayM] = today.split("-").map(Number);
  $("calMonth").textContent = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  $("calNext").disabled = cal.y > todayY || (cal.y === todayY && cal.m + 1 >= todayM);
  const blanks = (first.getDay() + 6) % 7;   // weeks start on Monday
  let html = "<span></span>".repeat(blanks);
  for (let day = 1; day <= length; day++) {
    const iso = `${cal.y}-${pad2(cal.m + 1)}-${pad2(day)}`;
    const done = logHas(cal.logs, habitId, iso);
    const counts = (!g.startDate || iso >= g.startDate) && (!g.deadline || iso <= g.deadline);
    const label = `${new Date(cal.y, cal.m, day).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${done ? ", checked in" : ""}`;
    html += `<button type="button" class="cal-day${done ? " is-done" : ""}${counts ? " in-goal" : ""}${iso === today ? " is-today" : ""}" data-iso="${iso}" aria-pressed="${done}" aria-label="${escapeHtml(label)}"${iso > today || !habitContext ? " disabled" : ""}>${day}</button>`;
  }
  $("calGrid").innerHTML = html;
}

function shiftCalendar(delta) {
  const g = state.goals.find(x => x.id === state.detailId);
  if (!g) return;
  const next = new Date(cal.y, cal.m + delta, 1);
  Object.assign(cal, { y: next.getFullYear(), m: next.getMonth(), logs: {} });
  loadCalendarMonth(g);
}

function renderDetailTasks(g) {
  const ul = $("tasksList");
  if (!g.tasks.length) {
    ul.innerHTML = `<li class="task-empty">No steps yet. Add the first one below.</li>`;
    return;
  }
  ul.innerHTML = g.tasks.map((t, i) => `
    <li class="task-item ${t.done ? "is-done" : ""}" data-id="${escapeHtml(t.id)}" data-task-index="${i}">
      <input type="checkbox" class="task-check" ${t.done ? "checked" : ""} aria-label="Mark “${escapeHtml(t.title)}” as done">
      <span class="task-title"><button type="button" class="task-title-edit" aria-label="Edit step ${i + 1}" dir="auto">${escapeHtml(t.title)}</button></span>
      <button type="button" class="task-drag" draggable="true" data-drag-index="${i}" aria-label="Drag step ${i + 1} to reorder" title="Drag to reorder">⠿</button>
      <span class="task-order-actions">
        <button type="button" data-move="-1" aria-label="Move step ${i + 1} up" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" data-move="1" aria-label="Move step ${i + 1} down" ${i === g.tasks.length - 1 ? "disabled" : ""}>↓</button>
      </span>
      <button type="button" class="task-remove" aria-label="Remove step ${i + 1}" title="Remove">×</button>
    </li>`).join("");

  ul.querySelectorAll(".task-item").forEach((li) => {
    const taskId = li.dataset.id;
    li.querySelector(".task-title-edit").addEventListener("click", () => editDetailTask(g, taskId, li));
    li.querySelector(".task-check").addEventListener("change", (e) => {
      const task = g.tasks.find((t) => t.id === taskId);
      if (!task) return;
      const before = isCompleted(g);
      task.done = e.target.checked;
      g.updatedAt = Date.now();
      save();
      renderDetailTasks(g);
      renderDetailProgress(g);
      render();
      if (!before && isCompleted(g)) showToast("Goal complete — nice work!", "success");
    });
    li.querySelector(".task-remove").addEventListener("click", () => {
      g.tasks = g.tasks.filter((t) => t.id !== taskId);
      save();
      renderDetailTasks(g);
      renderDetailProgress(g);
      render();
    });
    li.querySelectorAll("[data-move]").forEach((button) => {
      button.addEventListener("click", () => {
        const from = Number(li.dataset.taskIndex);
        const to = from + Number(button.dataset.move);
        if (to < 0 || to >= g.tasks.length) return;
        [g.tasks[from], g.tasks[to]] = [g.tasks[to], g.tasks[from]];
        save();
        renderDetailTasks(g);
      });
    });
  });
  enableTaskDrag(ul, g.tasks, () => {
    save();
    renderDetailTasks(g);
  });
}

function editDetailTask(g, taskId, row) {
  const task = g.tasks.find((item) => item.id === taskId);
  if (!task) return;
  const title = row.querySelector(".task-title");
  const input = document.createElement("input");
  input.className = "input task-edit-input";
  input.value = task.title;
  input.maxLength = 150;
  input.setAttribute("aria-label", "Step title");
  const actions = document.createElement("span");
  actions.className = "task-edit-actions";
  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.textContent = "Save";
  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.textContent = "Cancel";
  actions.append(saveButton, cancelButton);
  title.replaceChildren(input, actions);
  row.classList.add("editing");
  const finish = (commit) => {
    if (!row.isConnected) return;
    const value = input.value.trim();
    if (commit && !value) {
      input.setCustomValidity("Enter a step title.");
      input.reportValidity();
      input.focus();
      return;
    }
    if (commit && task.title !== value) {
      task.title = value;
      save();
      render();
    }
    renderDetailTasks(g);
    $("tasksList").querySelectorAll(".task-item").forEach((item) => {
      if (item.dataset.id === taskId) item.querySelector(".task-title-edit")?.focus();
    });
  };
  input.addEventListener("input", () => input.setCustomValidity(""));
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === "Enter");
    }
  });
  saveButton.addEventListener("click", () => finish(true));
  cancelButton.addEventListener("click", () => finish(false));
  input.focus();
  input.select();
}

function handleAddTask(e) {
  e.preventDefault();
  const g = state.goals.find((x) => x.id === state.detailId);
  if (!g) return;
  const title = $("newTaskInput").value.trim();
  if (!title) return;
  g.tasks.push({ id: uid(), title, done: false });
  g.updatedAt = Date.now();
  save();
  $("newTaskInput").value = "";
  renderDetailTasks(g);
  renderDetailProgress(g);
  render();
  $("newTaskInput").focus();
}

function handleGoalNotesInput() {
  const g = state.goals.find((x) => x.id === state.detailId);
  if (!g) return;
  g.notes = $("goalNotes").value;
  save();
}

function editCurrentGoal() {
  if (!state.detailId) return;
  const goalId = state.detailId;
  closeDetail();
  openWizard(goalId, { returnToDetail: true });
}

async function deleteCurrentGoal() {
  if (!state.detailId) return;
  const g = state.goals.find((x) => x.id === state.detailId);
  if (!g) return;
  const message = `Delete “${g.title}” and everything in it? This can't be undone.`;
  const dialog = window.appDialog || window.parent?.appDialog;
  const confirmed = dialog
    ? await dialog.confirm({ title: "Delete goal?", message, confirmLabel: "Delete", tone: "danger" })
    : confirm(message);
  if (!confirmed) return;
  state.goals = state.goals.filter((x) => x.id !== g.id);
  delete state.wizardDrafts[g.id];
  save();
  saveDrafts();
  closeDetail();
  render();
  showToast("Goal deleted", "success");
}

// ── Quick add habit ──────────────────────────────────────────────────────────
let habitRepeat = null;
function paintHabitPreview() {
  const name = $("habitNameInput").value.trim();
  $("habitPreview").classList.toggle("is-empty", !name);
  $("habitPreviewName").textContent = name || "Your new habit";
  $("habitPreviewRepeat").textContent = HabitRepeat.label(habitRepeat.get());
}

async function openHabitDialog() {
  $("habitForm").reset();
  $("habitError").hidden = true;
  if (!habitRepeat) {
    habitRepeat = HabitRepeat.mount($("habitRepeat"));
    habitRepeat.onChange(paintHabitPreview);
    $("habitNameInput").addEventListener("input", paintHabitPreview);
  }
  habitRepeat.set({});
  paintHabitPreview();
  const select = $("habitCategory");
  select.replaceChildren(new Option("Uncategorized", ""));
  try {
    const { categories = [] } = await habitRequest("categories");
    for (const c of categories) select.add(new Option(c.name, c.name));
  } catch { /* the habit can still be added uncategorized */ }
  $("habitDialog").showModal();
  $("habitNameInput").focus();
}

async function handleHabitSubmit(e) {
  e.preventDefault();
  const name = $("habitNameInput").value.trim();
  const error = $("habitError");
  if (!name) { error.textContent = "Give the habit a name."; error.hidden = false; $("habitNameInput").focus(); return; }
  const repeatError = habitRepeat.error();
  if (repeatError) { error.textContent = repeatError; error.hidden = false; return; }
  $("habitSubmit").disabled = true;
  try {
    await habitRequest("habits", { method: "POST", body: { name, category: $("habitCategory").value, color: "#64748b", ...habitRepeat.get() } });
    $("habitDialog").close();
    await refreshHabitContext();
    render();
    showToast("Habit added", "success");
  } catch (err) {
    error.textContent = err.message || "Couldn't add the habit.";
    error.hidden = false;
  } finally {
    $("habitSubmit").disabled = false;
  }
}

// ── Views: goals, or the Habit grid (the Habittify page, embedded) ───────────
function setView(view) {
  const habits = view === "habits";
  state.view = habits ? "habits" : "goals";
  document.body.classList.toggle("view-habits", habits);
  $("goalsView").hidden = habits;
  $("habitsView").hidden = !habits;
  $("newGoalBtn").hidden = habits;
  $("pageTitle").textContent = habits ? "Habit grid" : "Goals";
  $("viewToggle").textContent = habits ? "← Back to goals" : "Habit grid";
  $("habitsFrame").src = habits ? "/habittify/index.html?embed=1&v=goals-habits-1" : "about:blank";
  renderIntro();
  // Habits may have been renamed or removed in the grid.
  if (!habits) refreshHabitProgress();
}

function syncFrameTheme() {
  try {
    const doc = $("habitsFrame").contentDocument;
    if (doc?.documentElement) doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
  } catch { /* the frame is not ready */ }
}

async function refreshHabitProgress() {
  if ($("wizardModal").open || document.activeElement === $("goalNotes")) return;
  try { await appStorage.sync(); load(); habitContext = await LifeGoalProgress.load(state.goals, true); } catch (e) { habitContext = null; showToast(e.message, "error"); }
  refreshFinance();
  render();
  const g = state.goals.find(g => g.id === state.detailId);
  if (g) { renderDetailProgress(g); renderDetailMeta(g); }
}

// ── Toast ────────────────────────────────────────────────────────────────────
function showToast(message, type = "info") {
  const toast = $("toast");
  toast.textContent = message;
  toast.className = `toast ${type}`;
  void toast.offsetWidth;
  toast.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.remove("show"), 2400);
}

// ── Event wiring ─────────────────────────────────────────────────────────────
function setupEventListeners() {
  $("newGoalBtn").addEventListener("click", () => openWizard());
  $("emptyNewBtn").addEventListener("click", () => openWizard());

  $("viewToggle").addEventListener("click", () => setView(state.view === "habits" ? "goals" : "habits"));
  $("habitsFrame").addEventListener("load", syncFrameTheme);
  new MutationObserver(syncFrameTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  // Today bar and habit dialog
  $("todayChips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-habit]");
    if (chip) setHabitDone(chip.dataset.habit, habitToday(), chip.getAttribute("aria-pressed") !== "true");
  });
  $("addHabitBtn").addEventListener("click", openHabitDialog);
  $("habitForm").addEventListener("submit", handleHabitSubmit);
  $("habitForm").addEventListener("input", () => { $("habitError").hidden = true; });
  $("closeHabitDialog").addEventListener("click", () => $("habitDialog").close());
  $("cancelHabit").addEventListener("click", () => $("habitDialog").close());
  $("habitDialog").addEventListener("click", (e) => { if (e.target === $("habitDialog")) $("habitDialog").close(); });

  // List: check in, open a card, change filters
  $("goalsMain").addEventListener("click", (e) => {
    if (e.target.closest("#clearFilters")) {
      state.filters = { category: "", status: "" };
      render();
      return;
    }
    const check = e.target.closest("[data-checkin]");
    if (check) {
      setHabitDone(check.dataset.checkin, habitToday(), check.getAttribute("aria-pressed") !== "true");
      return;
    }
    const card = e.target.closest(".goal-card");
    if (card) openDetail(card.dataset.id);
  });
  $("statusFilter").addEventListener("click", (e) => {
    const button = e.target.closest("[data-status]");
    if (!button) return;
    state.filters.status = button.dataset.status;
    render();
  });
  $("categoryFilter").addEventListener("change", (e) => {
    state.filters.category = e.target.value;
    render();
  });

  // Form
  const form = $("wizardForm");
  form.addEventListener("submit", handleWizardSubmit);
  form.addEventListener("input", () => { clearWizardError(); syncDraft(); });
  form.addEventListener("change", (e) => {
    if (e.target.name === "progressSource" || e.target.id === "gHabit") { showSourcePanel(); clearWizardError(); }
    syncDraft();
  });
  $("closeWizard").addEventListener("click", () => closeWizard());
  $("cancelWizard").addEventListener("click", () => closeWizard());
  $("discardDraftBtn").addEventListener("click", discardDraft);
  $("wizardModal").addEventListener("click", (e) => {
    if (e.target === $("wizardModal")) closeWizard();
  });
  $("wizardModal").addEventListener("cancel", (e) => {
    e.preventDefault();
    closeWizard();
  });
  $("addTaskBtn").addEventListener("click", addWizardTask);
  $("taskTitle").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      addWizardTask();
    }
  });
  $("addMeasureBtn").addEventListener("click", () => {
    state.wizard.measures = readWizardMeasures();
    state.wizard.measures.push(blankMeasure());
    renderWizardMeasures();
    syncDraft();
    $("wizardMeasures").lastElementChild.querySelector("input").focus();
  });

  // Detail
  $("closeDetail").addEventListener("click", closeDetail);
  $("detailModal").addEventListener("click", (e) => {
    if (e.target === $("detailModal")) closeDetail();
  });
  $("detailModal").addEventListener("close", () => { state.detailId = null; });
  $("editGoalBtn").addEventListener("click", editCurrentGoal);
  $("deleteGoalBtn").addEventListener("click", deleteCurrentGoal);
  $("addTaskForm").addEventListener("submit", handleAddTask);
  $("detailCheckin").addEventListener("click", () => {
    const g = state.goals.find(x => x.id === state.detailId);
    if (g?.habitProgress?.habitId) setHabitDone(g.habitProgress.habitId, habitToday(), !habitDone(g.habitProgress.habitId));
  });
  $("calPrev").addEventListener("click", () => shiftCalendar(-1));
  $("calNext").addEventListener("click", () => shiftCalendar(1));
  $("calGrid").addEventListener("click", (e) => {
    const day = e.target.closest("[data-iso]");
    const g = state.goals.find(x => x.id === state.detailId);
    if (day && g?.habitProgress?.habitId) setHabitDone(g.habitProgress.habitId, day.dataset.iso, day.getAttribute("aria-pressed") !== "true");
  });
  $("openHabitGrid").addEventListener("click", () => { closeDetail(); setView("habits"); });
  $("goalNotes").addEventListener("input", handleGoalNotesInput);
}

document.addEventListener("DOMContentLoaded", async () => {
  await window.appStorageReady;
  load();
  try { habitContext = await LifeGoalProgress.load(state.goals, true); } catch (e) { showToast(e.message, "error"); }
  applyTheme();
  setupEventListeners();
  refreshFinance();
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || e.source !== parent) return;
    if (e.data?.type === "goals-refresh") refreshHabitProgress();
    if (e.data?.type === "goals-view") setView(e.data.view === "habits" ? "habits" : "goals");
  });
  window.addEventListener("focus", refreshHabitProgress);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshHabitProgress(); });
  setInterval(() => { if (!document.hidden) refreshHabitProgress(); }, 60000);
  render();
  if (new URLSearchParams(location.search).get("view") === "habits") setView("habits");
  const requestedGoal = new URLSearchParams(location.search).get("goal");
  const linkedGoal = state.goals.find(goal => String(goal.id) === requestedGoal);
  if (linkedGoal) openDetail(linkedGoal.id);
});
