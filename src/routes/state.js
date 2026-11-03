import express from 'express';
import { WEATHER_LOCATION_KEY, parseWeatherLocation } from '../weatherPreferences.js';
import { requireAuth, requireCsrf } from '../auth.js';
import { StateStore } from '../stateStore.js';

export const stateRouter = express.Router();

const ALLOWED_KEYS = new Set([
  'edi_focus_v1',
  'daramd_periods_v1',
  'daramd_active_period_v1',
  'daramd_v1',
  'kanban_boards_v1',
  'edi_goals_v1',
  'edi_goals_drafts_v1',
  'edi_films_v1',
  'edi_notes_v1',
  'edi_notepad_v1',
  'edi_todos_v1',
  'edi_growth_v1',
  'edi_currency_v1',
  'edi_calendar_v1',
  WEATHER_LOCATION_KEY,
  'edi_os_theme',
  'edifinance_theme',
  'habittify_theme',
  'edi_kanban_theme',
  'edi_goals_theme',
  'edi_notes_theme',
]);

stateRouter.get('/state.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    const store = new StateStore(req.user.id);
    const { data, revisions } = await store.getAll();

    res.json({
      data,
      revisions,
      csrf: req.csrf,
      user_id: req.user.id,
    });
  } catch (err) {
    console.error('State get error:', err);
    res.status(503).json({ error: 'Database unavailable.' });
  }
});

stateRouter.put('/state.php', requireAuth, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const payload = req.body;
  if (!payload || typeof payload !== 'object') {
    return res.status(400).json({ error: 'Invalid data' });
  }

  const { key, value, revision } = payload;
  const isBackup = typeof key === 'string' && /^legacy_backup_[0-9a-f]{32}$/.test(key);

  if (typeof key !== 'string' || (!ALLOWED_KEYS.has(key) && !isBackup) || typeof value !== 'string') {
    return res.status(400).json({ error: 'Invalid data' });
  }

  if (key === WEATHER_LOCATION_KEY && !parseWeatherLocation(value)) return res.status(400).json({error: 'Choose a valid weather location.'});

  if (!Object.prototype.hasOwnProperty.call(payload, 'revision')) {
    return res.status(409).json({ error: 'Reload the app to use the current save protocol.' });
  }

  if (revision !== null && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
    return res.status(400).json({ error: 'Invalid revision' });
  }

  try {
    const store = new StateStore(req.user.id);
    const newRevision = await store.compareAndSwap(key, value, revision);
    res.json({ ok: true, revision: newRevision });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('State update error:', err);
    res.status(503).json({ error: 'Database unavailable.' });
  }
});
