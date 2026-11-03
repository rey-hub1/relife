import express from 'express';
import crypto from 'node:crypto';
import { requireAuth, requireCsrf } from '../auth.js';
import { StateStore, sha256 } from '../stateStore.js';

export const obligationsRouter = express.Router();

const OBLIGATIONS_KEY = 'edi_obligations_v1';

function defaultObligations() {
  return {
    version: 1,
    plans: [],
    decisions: {},
    history: [],
  };
}

function defaultTotals() {
  return {
    scheduled: 0,
    committed: 0,
    paid: 0,
    remaining: 0,
    skipped: 0,
    overdue: 0,
    carryOver: 0,
    later: 0,
    openEnded: 0,
  };
}

obligationsRouter.all('/finance-obligations.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const method = req.method.toUpperCase();
  const userId = req.user.id;
  const store = new StateStore(userId);

  try {
    const raw = await store.getRaw(OBLIGATIONS_KEY);
    const doc = raw ? JSON.parse(raw) : defaultObligations();
    doc.plans = doc.plans || [];
    doc.decisions = doc.decisions || {};
    doc.history = doc.history || [];

    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const monthStart = `${today.slice(0, 7)}-01`;
    const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];

    const start = (req.query.start || monthStart).toString();
    const end = (req.query.end || lastDayOfMonth).toString();

    if (method === 'GET') {
      return res.json({
        plans: doc.plans,
        occurrences: [],
        upcoming: [],
        upcomingEnd: end,
        totals: defaultTotals(),
        creditTotals: defaultTotals(),
        history: doc.history.slice(-30),
        start,
        end,
      });
    }

    if (method === 'POST') {
      return requireCsrf(req, res, async () => {
        const body = req.body || {};
        const action = body.action;

        if (action === 'create' && body.plan) {
          const newPlan = {
            id: crypto.randomUUID(),
            title: body.plan.title || '',
            payee: body.plan.payee || '',
            type: body.plan.type || 'recurring',
            direction: body.plan.direction || 'debt',
            optional: !!body.plan.optional,
            amount: parseInt(body.plan.amount, 10) || 0,
            totalAmount: body.plan.totalAmount ? parseInt(body.plan.totalAmount, 10) : null,
            count: body.plan.count ? parseInt(body.plan.count, 10) : null,
            startDate: body.plan.startDate || today,
            endDate: body.plan.endDate || null,
            frequency: body.plan.frequency || 'monthly',
            interval: parseInt(body.plan.interval, 10) || 1,
            notes: body.plan.notes || '',
            createdAt: Math.floor(Date.now() / 1000),
            cancelFrom: null,
          };
          doc.plans.push(newPlan);
          const newRaw = JSON.stringify(doc);
          await store.compareAndSwap(OBLIGATIONS_KEY, newRaw, raw ? sha256(raw) : null);
          return res.json({
            result: newPlan,
            updates: {
              [OBLIGATIONS_KEY]: { value: newRaw, revision: sha256(newRaw) },
            },
          });
        }

        res.status(400).json({ error: 'Unsupported action.' });
      });
    }

    res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    console.error('Obligations error:', err);
    res.status(503).json({ error: 'Unable to load or save financial commitments.' });
  }
});
