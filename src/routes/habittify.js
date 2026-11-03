import express from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { query, withTransaction } from '../db.js';

export const habittifyRouter = express.Router();

const DEFAULT_ICON = '✓';

function cleanText(val, fallback = '', maxLength = 80) {
  const text = (val || fallback).toString().trim();
  return text.slice(0, maxLength);
}

/** Mirrors habit_repeat_input() in lib/habits.php: every day, chosen weekdays (1 = Monday), or every N days. */
function repeatFrom(payload, current = {}) {
  const bad = (message) => Object.assign(new Error(message), { badRequest: true });
  let kind = payload.repeat_kind ?? current.repeat_kind ?? 'daily';
  if (!['daily', 'weekly', 'every'].includes(kind)) throw bad('repeat_kind must be daily, weekly or every.');
  let days = payload.repeat_days ?? current.repeat_days ?? '';
  if (typeof days === 'string') days = days === '' ? [] : days.split(',');
  if (!Array.isArray(days)) throw bad('repeat_days must be a list of weekdays.');
  days = [...new Set(days.map((day) => parseInt(day, 10)))].sort((a, b) => a - b);
  if (days.some((day) => !(day >= 1 && day <= 7))) throw bad('Weekdays run from 1 (Monday) to 7 (Sunday).');
  const every = parseInt(payload.repeat_every ?? current.repeat_every ?? 1, 10);
  if (kind === 'weekly' && days.length === 0) throw bad('Pick at least one day of the week.');
  if (kind === 'weekly' && days.length === 7) kind = 'daily';
  if (kind === 'every' && !(every >= 2 && every <= 90)) throw bad('Repeat every 2 to 90 days.');
  return { kind, days: kind === 'weekly' ? days.join(',') : '', every: kind === 'every' ? every : 1 };
}

// Middleware: CSRF on mutating methods
function habittifyCsrf(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return requireCsrf(req, res, next);
  }
  next();
}

habittifyRouter.all('/habittify/api.php', requireAuth, habittifyCsrf, async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const method = req.method.toUpperCase();
  const route = ((req.query.route || '').toString()).replace(/^\/+|\/+$/g, '');
  const parts = route ? route.split('/') : [];
  const payload = req.body || {};
  const userId = req.user.id;

  try {
    // 1. GET habits
    if (method === 'GET' && route === 'habits') {
      const q = await query(
        `SELECT id, name, category, color, icon, created_at, repeat_kind, repeat_days, repeat_every FROM habits 
         WHERE user_id = $1 AND archived = 0 
         ORDER BY CASE WHEN category = '' THEN 1 ELSE 0 END, lower(category), id`,
        [userId]
      );
      return res.json({ habits: q.rows });
    }

    // 2. GET categories
    if (method === 'GET' && route === 'categories') {
      const q = await query(
        'SELECT id, name, created_at FROM categories WHERE user_id = $1 ORDER BY lower(name)',
        [userId]
      );
      return res.json({ categories: q.rows });
    }

    // 3. GET logs
    if (method === 'GET' && route === 'logs') {
      const start = (req.query.start || '').toString();
      const end = (req.query.end || '').toString();
      if (!start || !end) {
        return res.status(400).json({ error: 'start and end query parameters are required.' });
      }
      if (start > end) {
        return res.status(400).json({ error: 'start must be on or before end.' });
      }

      const q = await query(
        'SELECT habit_id, log_date FROM habit_logs WHERE user_id = $1 AND done = 1 AND log_date >= $2 AND log_date <= $3 ORDER BY log_date, habit_id',
        [userId, start, end]
      );
      const logs = {};
      for (const row of q.rows) {
        const d = row.log_date instanceof Date ? row.log_date.toISOString().split('T')[0] : row.log_date.toString();
        logs[d] = logs[d] || [];
        logs[d].push(parseInt(row.habit_id, 10));
      }
      return res.json({ logs });
    }

    // 4. POST habits
    if (method === 'POST' && route === 'habits') {
      const name = cleanText(payload.name);
      const categoryName = cleanText(payload.category, '', 60);
      const color = cleanText(payload.color, '#8b5cf6', 20) || '#8b5cf6';
      const icon = cleanText(payload.icon, DEFAULT_ICON, 4) || DEFAULT_ICON;

      if (!name) {
        return res.status(400).json({ error: 'Habit name is required.' });
      }
      if (categoryName) {
        const catRes = await query(
          'SELECT 1 FROM categories WHERE user_id = $1 AND name = $2',
          [userId, categoryName]
        );
        if (catRes.rows.length === 0) {
          return res.status(400).json({ error: 'Unknown category. Add it first.' });
        }
      }

      let repeat;
      try { repeat = repeatFrom(payload); } catch (err) { if (err.badRequest) return res.status(400).json({ error: err.message }); throw err; }
      const insertRes = await query(
        'INSERT INTO habits(user_id, name, category, color, icon, created_at, repeat_kind, repeat_days, repeat_every) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, name, category, color, icon, created_at, repeat_kind, repeat_days, repeat_every',
        [userId, name, categoryName, color, icon, new Date().toISOString(), repeat.kind, repeat.days, repeat.every]
      );
      return res.status(201).json({ habit: insertRes.rows[0] });
    }

    // 5. POST categories
    if (method === 'POST' && route === 'categories') {
      const name = cleanText(payload.name, '', 60);
      if (!name) {
        return res.status(400).json({ error: 'Category name is required.' });
      }
      try {
        const insertRes = await query(
          'INSERT INTO categories(user_id, name, created_at) VALUES ($1, $2, $3) RETURNING id, name, created_at',
          [userId, name, new Date().toISOString()]
        );
        return res.status(201).json({ category: insertRes.rows[0] });
      } catch (err) {
        if (err.code === '23505') {
          return res.status(409).json({ error: 'That category already exists.' });
        }
        throw err;
      }
    }

    // 6. POST logs/toggle
    if (method === 'POST' && route === 'logs/toggle') {
      const habitId = parseInt(payload.habit_id, 10);
      const date = (payload.date || '').toString();
      if (!habitId || isNaN(habitId)) {
        return res.status(400).json({ error: 'Valid habit_id is required.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ error: 'date must be YYYY-MM-DD.' });
      }

      let done = payload.done;
      if (done !== undefined && typeof done !== 'boolean') {
        return res.status(400).json({ error: 'done must be true or false.' });
      }

      await withTransaction(async (client) => {
        // Verify habit exists
        const hRes = await client.query(
          'SELECT id FROM habits WHERE user_id = $1 AND id = $2 AND archived = 0 FOR UPDATE',
          [userId, habitId]
        );
        if (hRes.rows.length === 0) {
          const err = new Error('Habit not found.');
          err.status = 404;
          throw err;
        }

        if (done === undefined) {
          const lRes = await client.query(
            'SELECT 1 FROM habit_logs WHERE user_id = $1 AND habit_id = $2 AND log_date = $3 AND done = 1',
            [userId, habitId, date]
          );
          done = lRes.rows.length === 0;
        }

        if (done) {
          await client.query(
            `INSERT INTO habit_logs (user_id, habit_id, log_date, done, created_at)
             VALUES ($1, $2, $3, 1, $4)
             ON CONFLICT (habit_id, log_date) DO UPDATE SET done = 1`,
            [userId, habitId, date, new Date().toISOString()]
          );
        } else {
          await client.query(
            'DELETE FROM habit_logs WHERE user_id = $1 AND habit_id = $2 AND log_date = $3',
            [userId, habitId, date]
          );
        }
      });

      return res.json({ done, habit_id: habitId, date });
    }

    // 7. PUT / PATCH habits / categories
    if (parts.length === 2 && (method === 'PUT' || method === 'PATCH') && /^\d+$/.test(parts[1])) {
      const id = parseInt(parts[1], 10);
      if (parts[0] === 'habits') {
        const name = cleanText(payload.name);
        const categoryName = cleanText(payload.category, '', 60);
        const color = cleanText(payload.color, '#8b5cf6', 20) || '#8b5cf6';
        const icon = cleanText(payload.icon, DEFAULT_ICON, 4) || DEFAULT_ICON;

        const currentRes = await query('SELECT repeat_kind, repeat_days, repeat_every FROM habits WHERE user_id = $1 AND id = $2 AND archived = 0', [userId, id]);
        if (currentRes.rows.length === 0) return res.status(404).json({ error: 'Habit not found.' });
        let repeat;
        try { repeat = repeatFrom(payload, currentRes.rows[0]); } catch (err) { if (err.badRequest) return res.status(400).json({ error: err.message }); throw err; }
        const uRes = await query(
          'UPDATE habits SET name = $1, category = $2, color = $3, icon = $4, repeat_kind = $5, repeat_days = $6, repeat_every = $7 WHERE user_id = $8 AND id = $9 AND archived = 0 RETURNING id, name, category, color, icon, created_at, repeat_kind, repeat_days, repeat_every',
          [name, categoryName, color, icon, repeat.kind, repeat.days, repeat.every, userId, id]
        );
        if (uRes.rows.length === 0) {
          return res.status(404).json({ error: 'Habit not found.' });
        }
        return res.json({ habit: uRes.rows[0] });
      }

      if (parts[0] === 'categories') {
        const name = cleanText(payload.name, '', 60);
        if (!name) return res.status(400).json({ error: 'Category name is required.' });

        const updated = await withTransaction(async (client) => {
          const oldRes = await client.query('SELECT name FROM categories WHERE user_id = $1 AND id = $2', [userId, id]);
          if (oldRes.rows.length === 0) {
            const err = new Error('Category not found.');
            err.status = 404;
            throw err;
          }
          const oldName = oldRes.rows[0].name;

          const catUpdate = await client.query(
            'UPDATE categories SET name = $1 WHERE user_id = $2 AND id = $3 RETURNING id, name, created_at',
            [name, userId, id]
          );
          await client.query(
            'UPDATE habits SET category = $1 WHERE user_id = $2 AND category = $3',
            [name, userId, oldName]
          );
          return catUpdate.rows[0];
        });

        return res.json({ category: updated });
      }
    }

    // 8. DELETE habits / categories
    if (parts.length === 2 && method === 'DELETE' && /^\d+$/.test(parts[1])) {
      const id = parseInt(parts[1], 10);
      if (parts[0] === 'habits') {
        const dRes = await query('DELETE FROM habits WHERE user_id = $1 AND id = $2', [userId, id]);
        if (dRes.rowCount === 0) {
          return res.status(404).json({ error: 'Habit not found.' });
        }
        return res.json({ ok: true });
      }

      if (parts[0] === 'categories') {
        await withTransaction(async (client) => {
          const oldRes = await client.query('SELECT name FROM categories WHERE user_id = $1 AND id = $2', [userId, id]);
          if (oldRes.rows.length === 0) {
            const err = new Error('Category not found.');
            err.status = 404;
            throw err;
          }
          await client.query("UPDATE habits SET category = '' WHERE user_id = $1 AND category = $2", [userId, oldRes.rows[0].name]);
          await client.query('DELETE FROM categories WHERE user_id = $1 AND id = $2', [userId, id]);
        });
        return res.json({ ok: true });
      }
    }

    res.status(404).json({ error: 'Not found.' });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('Habittify error:', err);
    res.status(503).json({ error: 'Database unavailable.' });
  }
});
