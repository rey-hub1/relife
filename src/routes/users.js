import express from 'express';
import bcrypt from 'bcryptjs';
import { requireAuth, requireCsrf } from '../auth.js';
import { query, withTransaction } from '../db.js';

export const usersRouter = express.Router();

usersRouter.get('/users.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Account administration is unavailable.' });
  }

  try {
    const q = await query('SELECT id, username, role, active, created_at FROM app_users ORDER BY id');
    res.json({
      users: q.rows.map((u) => ({
        id: parseInt(u.id, 10),
        username: u.username,
        role: u.role,
        active: !!u.active,
        created_at: u.created_at,
      })),
      current_user_id: req.user.id,
      csrf: req.csrf,
    });
  } catch (err) {
    console.error('Users list error:', err);
    res.status(500).json({ error: 'Database unavailable.' });
  }
});

usersRouter.post('/users.php', requireAuth, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Account administration is unavailable.' });
  }

  const input = req.body || {};
  const action = input.action;
  const name = (input.username || '').toString().trim();
  const password = (input.password || '').toString();
  const confirmPassword = (input.confirm_password || '').toString();
  const currentPassword = (input.current_password || '').toString();

  if (!['create', 'update'].includes(action)) {
    return res.status(400).json({ error: 'Invalid account action.' });
  }

  if (!name || name.length > 190 || /[\x00-\x20\x7f]/.test(name)) {
    return res.status(400).json({ error: 'Use a username of 1–190 characters without spaces.' });
  }

  if ((action === 'create' || password) && (password.length < 12 || password.length > 72)) {
    return res.status(400).json({ error: 'Use a password of 12–72 bytes.' });
  }

  if (password && password !== confirmPassword) {
    return res.status(400).json({ error: 'The passwords do not match.' });
  }

  try {
    const result = await withTransaction(async (client) => {
      const allQ = await client.query('SELECT id, username, password_hash, role, active FROM app_users ORDER BY id FOR UPDATE');
      const current = allQ.rows.find((u) => u.id === req.user.id);

      if (!current || !current.active || current.role !== 'admin' || !(await bcrypt.compare(currentPassword, current.password_hash))) {
        const err = new Error('Your current password is incorrect.');
        err.status = 403;
        throw err;
      }

      if (action === 'create') {
        const hash = await bcrypt.hash(password, 12);
        const ins = await client.query(
          'INSERT INTO app_users(username, password_hash, role, active) VALUES ($1, $2, $3, 1) RETURNING id, username, role, active, created_at',
          [name, hash, 'admin']
        );
        return ins.rows[0];
      }

      if (action === 'update') {
        const targetId = parseInt(input.id, 10);
        const target = allQ.rows.find((u) => u.id === targetId);
        if (!target) {
          const err = new Error('User not found.');
          err.status = 404;
          throw err;
        }

        const active = input.active !== undefined ? (input.active ? 1 : 0) : target.active;
        const newHash = password ? await bcrypt.hash(password, 12) : target.password_hash;

        const upd = await client.query(
          'UPDATE app_users SET username = $1, password_hash = $2, active = $3 WHERE id = $4 RETURNING id, username, role, active, created_at',
          [name, newHash, active, targetId]
        );
        return upd.rows[0];
      }
    });

    res.json({
      ok: true,
      user: {
        id: result.id,
        username: result.username,
        role: result.role,
        active: !!result.active,
        created_at: result.created_at,
      },
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err.code === '23505') {
      return res.status(409).json({ error: 'That username is already in use.' });
    }
    console.error('Users error:', err);
    res.status(500).json({ error: 'Could not perform account operation.' });
  }
});
