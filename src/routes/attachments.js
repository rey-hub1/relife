import express from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { query } from '../db.js';

export const attachmentsRouter = express.Router();

attachmentsRouter.all('/attachments.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const method = req.method.toUpperCase();
  const userId = req.user.id;

  try {
    if (method === 'GET' && !req.query.id) {
      const boardId = (req.query.board || '').toString();
      const cardId = (req.query.card || '').toString();
      if (!boardId || !cardId) {
        return res.json({ attachments: [], maxSize: 8388608 });
      }

      const q = await query(
        'SELECT * FROM card_attachments WHERE user_id = $1 AND board_id = $2 AND card_id = $3 ORDER BY created_at, attachment_id',
        [userId, boardId, cardId]
      );
      const attachments = q.rows.map((r) => ({
        id: r.attachment_id,
        name: r.filename,
        size: parseInt(r.byte_size, 10),
        createdAt: r.created_at,
        url: `/attachments.php?id=${r.attachment_id}`,
      }));
      return res.json({ attachments, maxSize: 8388608 });
    }

    if (method === 'DELETE') {
      return requireCsrf(req, res, async () => {
        const id = (req.query.id || '').toString();
        const del = await query('DELETE FROM card_attachments WHERE user_id = $1 AND attachment_id = $2', [userId, id]);
        if (del.rowCount === 0) {
          return res.status(404).json({ error: 'Attachment not found.' });
        }
        res.json({ ok: true });
      });
    }

    res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    console.error('Attachments error:', err);
    res.status(503).json({ error: 'Unable to process attachment request.' });
  }
});
