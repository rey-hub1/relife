import express from 'express';
import crypto from 'node:crypto';
import { requireAuth, requireCsrf } from '../auth.js';
import { StateStore, sha256 } from '../stateStore.js';
import { withTransaction, query } from '../db.js';

export const kanbanRouter = express.Router();

kanbanRouter.post('/kanban.php', requireAuth, requireCsrf, async (req, res) => {
  const body = req.body || {};
  const userId = req.user.id;
  const store = new StateStore(userId);

  try {
    // 1. Action: to_goal
    if (body.action === 'to_goal') {
      const { board_id, column_id, card_id, revisions } = body;
      if (!board_id || !column_id || !card_id || !revisions) {
        return res.status(422).json({ error: 'Missing required parameters.' });
      }

      const result = await withTransaction(async (client) => {
        // Read current state
        const kRes = await client.query('SELECT state_value FROM app_state WHERE user_id = $1 AND state_key = $2 FOR UPDATE', [userId, 'kanban_boards_v1']);
        const gRes = await client.query('SELECT state_value FROM app_state WHERE user_id = $1 AND state_key = $2 FOR UPDATE', [userId, 'edi_goals_v1']);

        const kRaw = kRes.rows[0]?.state_value || '{"boards":[]}';
        const gRaw = gRes.rows[0]?.state_value || '{"goals":[]}';

        if (revisions.kanban_boards_v1 && revisions.kanban_boards_v1 !== sha256(kRaw)) {
          const err = new Error('Project data changed elsewhere.');
          err.status = 409;
          throw err;
        }

        const kDoc = JSON.parse(kRaw);
        const gDoc = JSON.parse(gRaw);

        let foundCard = null;
        let boardName = 'Project';

        for (const board of kDoc.boards || []) {
          if (board.id !== board_id) continue;
          boardName = board.name || 'Project';
          for (const column of board.columns || []) {
            if (column.id !== column_id) continue;
            const idx = (column.cards || []).findIndex((c) => c.id === card_id);
            if (idx !== -1) {
              foundCard = column.cards[idx];
              column.cards.splice(idx, 1);
              break;
            }
          }
        }

        if (!foundCard) {
          const err = new Error('Card not found.');
          err.status = 404;
          throw err;
        }

        const newGoal = {
          id: crypto.randomUUID(),
          title: foundCard.title || '',
          description: foundCard.description || '',
          type: 'checklist',
          status: 'active',
          items: (foundCard.checklist || []).map((item) => ({
            id: crypto.randomUUID(),
            text: item.text || item.title || '',
            done: !!item.done,
          })),
          created_at: new Date().toISOString(),
          tags: [boardName],
        };

        gDoc.goals = gDoc.goals || [];
        gDoc.goals.push(newGoal);

        const newKRaw = JSON.stringify(kDoc);
        const newGRaw = JSON.stringify(gDoc);

        await client.query('UPDATE app_state SET state_value = $1 WHERE user_id = $2 AND state_key = $3', [newKRaw, userId, 'kanban_boards_v1']);
        await client.query('UPDATE app_state SET state_value = $1 WHERE user_id = $2 AND state_key = $3', [newGRaw, userId, 'edi_goals_v1']);

        return {
          goal: newGoal,
          revisions: {
            kanban_boards_v1: sha256(newKRaw),
            edi_goals_v1: sha256(newGRaw),
          },
        };
      });

      return res.json(result);
    }

    // 2. Action: move card between boards
    const { source_board_id, source_column_id, card_id, destination_board_id, destination_column_id, revision } = body;
    if (!source_board_id || !source_column_id || !card_id || !destination_board_id || !destination_column_id || !revision) {
      return res.status(422).json({ error: 'Missing parameters for moving card.' });
    }

    const newKRaw = await withTransaction(async (client) => {
      const q = await client.query('SELECT state_value FROM app_state WHERE user_id = $1 AND state_key = $2 FOR UPDATE', [userId, 'kanban_boards_v1']);
      const currentRaw = q.rows[0]?.state_value || '{"boards":[]}';
      if (sha256(currentRaw) !== revision) {
        const err = new Error('Project data changed elsewhere. Reload before moving this card.');
        err.status = 409;
        throw err;
      }

      const doc = JSON.parse(currentRaw);
      const sourceBoard = (doc.boards || []).find((b) => b.id === source_board_id);
      const targetBoard = (doc.boards || []).find((b) => b.id === destination_board_id);

      if (!sourceBoard || !targetBoard) {
        const err = new Error('Project not found.');
        err.status = 404;
        throw err;
      }

      const sourceCol = (sourceBoard.columns || []).find((c) => c.id === source_column_id);
      const targetCol = (targetBoard.columns || []).find((c) => c.id === destination_column_id);

      if (!sourceCol || !targetCol) {
        const err = new Error('List not found.');
        err.status = 404;
        throw err;
      }

      const cardIdx = (sourceCol.cards || []).findIndex((c) => c.id === card_id);
      if (cardIdx === -1) {
        const err = new Error('Card not found.');
        err.status = 404;
        throw err;
      }

      const card = sourceCol.cards[cardIdx];
      sourceCol.cards.splice(cardIdx, 1);
      card.updatedAt = new Date().toISOString();
      targetCol.cards = targetCol.cards || [];
      targetCol.cards.push(card);

      doc.activeBoardId = targetBoard.id;
      const updatedStr = JSON.stringify(doc);

      await client.query('UPDATE app_state SET state_value = $1 WHERE user_id = $2 AND state_key = $3', [updatedStr, userId, 'kanban_boards_v1']);
      await client.query('UPDATE card_attachments SET board_id = $1 WHERE user_id = $2 AND board_id = $3 AND card_id = $4', [targetBoard.id, sourceBoard.id, card.id]);

      return updatedStr;
    });

    res.json({
      value: newKRaw,
      revision: sha256(newKRaw),
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('Kanban card error:', err);
    res.status(503).json({ error: 'Unable to process card request.' });
  }
});
