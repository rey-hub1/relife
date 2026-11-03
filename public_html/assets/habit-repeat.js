// How often a habit is due: every day, certain weekdays, or every few days. One picker for every
// page that makes or edits a habit, and the same "is it due today" rule the server uses
// (habit_is_due in lib/habits.php), so what the page shows is what the Notion task follows.
(() => {
  const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
  const FULL = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MODES = [['daily', 'Every day'], ['weekly', 'Certain days'], ['every', 'Every few days']];

  const parseDays = (value) => (Array.isArray(value) ? value : String(value || '').split(','))
    .map(Number).filter((day) => day >= 1 && day <= 7).sort((a, b) => a - b);

  /** "Every day", "Mon · Wed · Fri", "Weekdays", "Every Monday", "Every 3 days". */
  function label(habit) {
    const kind = habit?.repeat_kind || 'daily';
    if (kind === 'weekly') {
      const days = parseDays(habit.repeat_days);
      if (days.join() === '1,2,3,4,5') return 'Weekdays';
      if (days.join() === '6,7') return 'Weekends';
      if (days.length === 1) return `Every ${FULL[days[0]]}`;
      return days.map((day) => DAYS[day - 1][1]).join(' · ') || 'Every day';
    }
    if (kind === 'every') return `Every ${Math.max(2, Number(habit.repeat_every) || 2)} days`;
    return 'Every day';
  }

  /** Same rule as habit_is_due(): weekly by weekday (1 = Monday), every N days counted from the day it was made. */
  function isDue(habit, iso) {
    const kind = habit?.repeat_kind || 'daily';
    const day = new Date(`${iso}T00:00:00Z`);
    if (kind === 'weekly') return parseDays(habit.repeat_days).includes(((day.getUTCDay() + 6) % 7) + 1);
    if (kind === 'every') {
      const every = Math.max(2, Number(habit.repeat_every) || 2);
      const passed = Math.round((day - new Date(`${String(habit.created_at || iso).slice(0, 10)}T00:00:00Z`)) / 86400000);
      return passed >= 0 && passed % every === 0;
    }
    return true;
  }

  function note(value) {
    if (value.kind === 'weekly') {
      if (!value.days.size) return 'Pick at least one day.';
      const text = label({ repeat_kind: 'weekly', repeat_days: [...value.days] });
      if (text === 'Weekdays' || text === 'Weekends') return `Due on ${text.toLowerCase()}.`;
      return text.startsWith('Every ') ? `Due ${text.charAt(0).toLowerCase()}${text.slice(1)}.` : `Due on ${text}.`;
    }
    if (value.kind === 'every') return `Due every ${value.every} days, counted from the day the habit was made.`;
    return 'Due every day.';
  }

  /**
   * Fills `host` with the picker. Returns { get, set, error, onChange }; get() is what the habit
   * API takes: { repeat_kind, repeat_days, repeat_every }.
   */
  function mount(host, initial = {}) {
    const id = `repeat${Math.random().toString(36).slice(2, 8)}`;
    const value = { kind: initial.repeat_kind || 'daily', days: new Set(parseDays(initial.repeat_days)), every: Math.max(2, Number(initial.repeat_every) || 2) };
    const listeners = [];
    host.classList.add('repeat-picker');
    host.innerHTML = `
      <span class="repeat-title" id="${id}-title">How often?</span>
      <div class="repeat-modes" role="radiogroup" aria-labelledby="${id}-title">
        ${MODES.map(([mode, text]) => `<button type="button" class="repeat-mode" role="radio" data-mode="${mode}">${text}</button>`).join('')}
      </div>
      <div class="repeat-days" role="group" aria-label="Days of the week">
        ${DAYS.map(([day, text]) => `<button type="button" class="repeat-day" data-day="${day}" aria-pressed="false" aria-label="${FULL[day]}">${text}</button>`).join('')}
      </div>
      <label class="repeat-every"><span>Every</span><input type="number" min="2" max="90" inputmode="numeric" data-every><span>days</span></label>
      <p class="repeat-note" aria-live="polite"></p>`;
    const modes = [...host.querySelectorAll('[data-mode]')];
    const dayButtons = [...host.querySelectorAll('[data-day]')];
    const everyInput = host.querySelector('[data-every]');
    const dayRow = host.querySelector('.repeat-days');
    const everyRow = host.querySelector('.repeat-every');
    const noteEl = host.querySelector('.repeat-note');

    const get = () => ({ repeat_kind: value.kind, repeat_days: value.kind === 'weekly' ? [...value.days].sort((a, b) => a - b) : [], repeat_every: value.kind === 'every' ? value.every : 1 });
    const error = () => (value.kind === 'weekly' && !value.days.size ? 'Pick at least one day of the week.' : value.kind === 'every' && !(value.every >= 2 && value.every <= 90) ? 'Repeat every 2 to 90 days.' : '');
    function paint() {
      for (const button of modes) { const on = button.dataset.mode === value.kind; button.setAttribute('aria-checked', String(on)); button.tabIndex = on ? 0 : -1; }
      for (const button of dayButtons) button.setAttribute('aria-pressed', String(value.days.has(Number(button.dataset.day))));
      dayRow.hidden = value.kind !== 'weekly';
      everyRow.hidden = value.kind !== 'every';
      if (document.activeElement !== everyInput) everyInput.value = String(value.every);
      noteEl.textContent = note(value);
    }
    const changed = () => { paint(); for (const listener of listeners) listener(get()); };

    for (const button of modes) {
      button.addEventListener('click', () => { value.kind = button.dataset.mode; if (value.kind === 'weekly' && !value.days.size) value.days = new Set([1, 2, 3, 4, 5]); changed(); });
      button.addEventListener('keydown', (event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = modes[(modes.indexOf(button) + step + modes.length) % modes.length];
        next.focus();
        next.click();
      });
    }
    for (const button of dayButtons) button.addEventListener('click', () => { const day = Number(button.dataset.day); if (!value.days.delete(day)) value.days.add(day); changed(); });
    everyInput.addEventListener('input', () => { const number = Math.round(Number(everyInput.value)); if (number >= 2 && number <= 90) value.every = number; changed(); });
    everyInput.addEventListener('blur', () => { everyInput.value = String(value.every); });
    paint();

    return {
      get,
      error,
      onChange: (listener) => { listeners.push(listener); },
      set(habit = {}) {
        value.kind = habit.repeat_kind || 'daily';
        value.days = new Set(parseDays(habit.repeat_days));
        value.every = Math.max(2, Number(habit.repeat_every) || 2);
        changed();
      },
    };
  }

  window.HabitRepeat = { mount, label, isDue };
})();
