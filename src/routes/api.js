import express from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { StateStore, sha256 } from '../stateStore.js';
import { query, withTransaction } from '../db.js';

export const apiRouter = express.Router();

function getTodayString() {
  const d = new Date();
  return d.toISOString().split('T')[0];
}

// Authentication middleware for /api/v1
apiRouter.use(async (req, res, next) => {
  // Check Bearer token first
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (config.apiToken && token === config.apiToken) {
      req.user = { id: 1, username: 'api_user', role: 'admin' };
      return next();
    }
  }

  // Otherwise check if user is authenticated via cookie
  if (req.user) {
    return next();
  }

  return res.status(401).json({ error: 'Authentication required.' });
});

apiRouter.get('/health', (req, res) => {
  res.json({ ok: true, version: 1 });
});

apiRouter.get('/dashboard', async (req, res) => {
  const today = getTodayString();
  const userId = req.user.id;
  const store = new StateStore(userId);

  try {
    // 1. Goals
    const goalsRaw = await store.getRaw('edi_goals_v1');
    const goalsDoc = goalsRaw ? JSON.parse(goalsRaw) : { goals: [] };
    const goals = goalsDoc.goals || [];
    const goalCounts = { active: 0, completed: 0, overdue: 0 };
    for (const g of goals) {
      const isCompleted = g.status === 'completed';
      if (isCompleted) {
        goalCounts.completed++;
      } else {
        goalCounts.active++;
        if (g.deadline && g.deadline < today) {
          goalCounts.overdue++;
        }
      }
    }

    // 2. Tasks
    const kanbanRaw = await store.getRaw('kanban_boards_v1');
    const kanbanDoc = kanbanRaw ? JSON.parse(kanbanRaw) : { boards: [] };
    const taskCounts = { open: 0, overdue: 0, due_today: 0 };
    for (const board of kanbanDoc.boards || []) {
      for (const col of board.columns || []) {
        for (const card of col.cards || []) {
          const isDone = col.title?.toLowerCase().includes('done') || card.done;
          if (!isDone) {
            taskCounts.open++;
            if (card.dueDate) {
              if (card.dueDate < today) taskCounts.overdue++;
              if (card.dueDate === today) taskCounts.due_today++;
            }
          }
        }
      }
    }

    // 3. Habits
    const habitListRes = await query(
      'SELECT id FROM habits WHERE user_id = $1 AND archived = 0',
      [userId]
    );
    const habitLogsRes = await query(
      'SELECT habit_id FROM habit_logs WHERE user_id = $1 AND log_date = $2 AND done = 1',
      [userId, today]
    );
    const habitCounts = {
      completed_today: habitLogsRes.rows.length,
      total_today: habitListRes.rows.length,
    };

    // 4. Notes
    const notesRaw = await store.getRaw('edi_notes_v1');
    const notesDoc = notesRaw ? JSON.parse(notesRaw) : { notes: [] };
    const nonSecretNotes = (notesDoc.notes || []).filter((n) => !n.secret);
    nonSecretNotes.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    const recentNotes = nonSecretNotes.slice(0, 5).map((n) => ({
      id: n.id,
      title: n.title,
      preview: (n.body || '').slice(0, 180),
      updated: n.updated || null,
    }));

    // 5. Finance
    const financeRaw = await store.getRaw('daramd_periods_v1');
    const periods = financeRaw ? JSON.parse(financeRaw) : {};
    const activeKey = (await store.getRaw('daramd_active_period_v1')) || Object.keys(periods)[0] || 'Current';
    const activePeriod = periods[activeKey] || { incomes: [], expenses: [] };
    const incomeTotal = (activePeriod.incomes || []).reduce((acc, cur) => acc + (cur.amount || 0), 0);
    const expenseTotal = (activePeriod.expenses || []).reduce((acc, cur) => acc + (cur.amount || 0), 0);

    res.json({
      today,
      timezone: config.timezone,
      goals: goalCounts,
      tasks: taskCounts,
      habits: habitCounts,
      finance: {
        active_period: activeKey,
        income_total: incomeTotal,
        expense_total: expenseTotal,
        balance: incomeTotal - expenseTotal,
      },
      recent_notes: recentNotes,
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard data.' });
  }
});

// Goals API
apiRouter.get('/goals', async (req, res) => {
  const store = new StateStore(req.user.id);
  const raw = await store.getRaw('edi_goals_v1');
  const doc = raw ? JSON.parse(raw) : { goals: [] };
  res.json(doc.goals || []);
});

// Tasks API
apiRouter.get('/tasks', async (req, res) => {
  const store = new StateStore(req.user.id);
  const raw = await store.getRaw('kanban_boards_v1');
  const doc = raw ? JSON.parse(raw) : { boards: [] };
  const tasks = [];
  for (const b of doc.boards || []) {
    for (const c of b.columns || []) {
      for (const card of c.cards || []) {
        tasks.push({
          id: card.id,
          title: card.title,
          board_id: b.id,
          column_id: c.id,
          done: c.title?.toLowerCase().includes('done') || !!card.done,
          due_date: card.dueDate || null,
        });
      }
    }
  }
  res.json(tasks);
});

// Habits API
apiRouter.get('/habits', async (req, res) => {
  const q = await query(
    `SELECT id, name, category, color, icon, created_at FROM habits 
     WHERE user_id = $1 AND archived = 0 
     ORDER BY CASE WHEN category = '' THEN 1 ELSE 0 END, lower(category), id`,
    [req.user.id]
  );
  res.json(q.rows);
});

// Finance API
apiRouter.get('/finance', async (req, res) => {
  const store = new StateStore(req.user.id);
  const raw = await store.getRaw('daramd_periods_v1');
  const periods = raw ? JSON.parse(raw) : {};
  res.json(periods);
});

// Notes API
apiRouter.get('/notes', async (req, res) => {
  const store = new StateStore(req.user.id);
  const raw = await store.getRaw('edi_notes_v1');
  const doc = raw ? JSON.parse(raw) : { notes: [] };
  const notes = (doc.notes || []).filter((n) => !n.secret);
  res.json(notes);
});
