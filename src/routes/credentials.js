import express from 'express';
import bcrypt from 'bcryptjs';
import { requireAuth, requireCsrf, credentialFingerprint, signData, setSessionCookie } from '../auth.js';
import { query, withTransaction } from '../db.js';

export const credentialsRouter = express.Router();

credentialsRouter.get('/credentials.php', requireAuth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    username: req.user.username,
    user_id: req.user.id,
    role: req.user.role,
    csrf: req.csrf,
  });
});

credentialsRouter.post('/credentials.php', requireAuth, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  const input = req.body;
  if (!input || typeof input !== 'object') {
    return res.status(400).json({ error: 'Invalid request.' });
  }

  const currentPassword = (input.current_password || '').toString();
  const newUsername = (input.new_username || '').toString().trim();
  const newPassword = (input.new_password || '').toString();
  const confirmPassword = (input.confirm_password || '').toString();

  if (!currentPassword) {
    return res.status(400).json({ error: 'Enter your current password to confirm this change.' });
  }
  if (!newUsername || newUsername.length > 190 || /[\x00-\x20\x7F]/.test(newUsername)) {
    return res.status(400).json({ error: 'Choose a username of 1–190 characters with no spaces.' });
  }
  if (newPassword && (newPassword.length < 12 || newPassword.length > 72)) {
    return res.status(400).json({ error: 'A new password must be between 12 and 72 bytes.' });
  }
  if (newPassword && newPassword !== confirmPassword) {
    return res.status(400).json({ error: 'The new passwords do not match.' });
  }

  try {
    const updated = await withTransaction(async (client) => {
      const q = await client.query(
        'SELECT username, password_hash FROM app_users WHERE id = $1 FOR UPDATE',
        [req.user.id]
      );
      const user = q.rows[0];
      if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
        const err = new Error('Your current password is incorrect.');
        err.status = 403;
        throw err;
      }

      if (newUsername === user.username && !newPassword) {
        const err = new Error('Enter a new username or a new password.');
        err.status = 400;
        throw err;
      }

      const passwordHash = newPassword
        ? await bcrypt.hash(newPassword, 12)
        : user.password_hash;

      await client.query(
        'UPDATE app_users SET username = $1, password_hash = $2 WHERE id = $3',
        [newUsername, passwordHash, req.user.id]
      );

      return {
        username: newUsername,
        passwordHash,
      };
    });

    const fingerprint = credentialFingerprint(updated.username, updated.passwordHash);
    const newToken = signData({
      userId: req.user.id,
      username: updated.username,
      fingerprint,
      csrf: req.csrf,
    });
    setSessionCookie(res, newToken);

    res.json({
      ok: true,
      username: updated.username,
      csrf: req.csrf,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err.code === '23505') {
      return res.status(409).json({ error: 'That username is already in use.' });
    }
    console.error('Credentials update error:', err);
    res.status(500).json({ error: 'Could not update sign-in credentials.' });
  }
});
