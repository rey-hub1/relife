import express from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { ApiError } from '../notion.js';
import { creditAction, creditState } from '../credit.js';

// Finance → Credit. Same contract as the other Notion routes: `{data}` on success,
// `{error:{code,message,details}}` on failure, writes need the session CSRF token.
export const creditRouter = express.Router();

const fail = (res, error, label) => {
  if (error instanceof ApiError) return res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details ?? {} } });
  console.error(`LifeOS ${label} failed:`, error);
  return res.status(503).json({ error: { code: `${label}_failed`, message: 'Credit is unavailable right now. Please try again.', details: {} } });
};

creditRouter.get('/credit.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    res.json({ data: await creditState(req.user.id) });
  } catch (error) {
    fail(res, error, 'credit');
  }
});

creditRouter.post('/credit.php', requireAuth, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { action, ...body } = req.body || {};
    res.json({ data: await creditAction(req.user.id, String(action ?? ''), body) });
  } catch (error) {
    fail(res, error, 'credit');
  }
});
