import express from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { query, withTransaction } from '../db.js';

export const assistantRouter = express.Router();

assistantRouter.get('/assistant.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const view = (req.query.view || 'settings').toString();
  const userId = req.user.id;

  try {
    if (view === 'settings') {
      const q = await query('SELECT * FROM assistant_settings WHERE user_id = $1', [userId]);
      const row = q.rows[0] || {};
      return res.json({
        provider: row.provider || 'openai_compatible',
        model: row.model || 'main2',
        baseUrl: row.base_url || 'http://127.0.0.1:20128/v1',
        hasKey: !!row.api_secret,
        hasNotionToken: !!row.notion_secret,
        notionVersion: row.notion_version || '2025-09-03',
        confirmMutations: !!row.confirm_mutations,
        systemPrompt: row.system_prompt || '',
        enabledTools: row.enabled_tools ? row.enabled_tools.split(',').filter(Boolean) : [],
        providers: [
          { id: 'openai_compatible', name: 'OpenAI Compatible / Local' },
          { id: 'anthropic', name: 'Anthropic Claude' },
          { id: 'gemini', name: 'Google Gemini' },
        ],
        catalog: [],
        ready: true,
      });
    }

    if (view === 'threads') {
      const q = await query(
        'SELECT id, title, created_at, updated_at FROM assistant_threads WHERE user_id = $1 ORDER BY updated_at DESC',
        [userId]
      );
      return res.json({ threads: q.rows });
    }

    if (view === 'thread') {
      const threadId = parseInt(req.query.thread, 10);
      if (!threadId) {
        return res.status(400).json({ error: 'Valid thread ID is required.' });
      }

      const tRes = await query('SELECT id, title, created_at, updated_at FROM assistant_threads WHERE id = $1 AND user_id = $2', [threadId, userId]);
      if (tRes.rows.length === 0) {
        return res.status(404).json({ error: 'Thread not found.' });
      }

      const mRes = await query(
        'SELECT id, role, content, tool_calls, tool_call_id, tool_name, created_at FROM assistant_messages WHERE thread_id = $1 ORDER BY id ASC',
        [threadId]
      );
      const pRes = await query(
        'SELECT id, tool_call_id, tool_name, arguments, created_at FROM assistant_pending WHERE thread_id = $1 ORDER BY id ASC',
        [threadId]
      );

      return res.json({
        thread: tRes.rows[0],
        messages: mRes.rows,
        pending: pRes.rows,
      });
    }

    res.status(404).json({ error: 'Unknown view.' });
  } catch (err) {
    console.error('Assistant view error:', err);
    res.status(503).json({ error: 'Assistant unavailable.' });
  }
});

assistantRouter.delete('/assistant.php', requireAuth, requireCsrf, async (req, res) => {
  const threadId = parseInt(req.query.thread, 10);
  if (!threadId) return res.status(400).json({ error: 'Valid thread ID is required.' });

  try {
    await query('DELETE FROM assistant_threads WHERE id = $1 AND user_id = $2', [threadId, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete thread error:', err);
    res.status(500).json({ error: 'Failed to delete thread.' });
  }
});

assistantRouter.post('/assistant.php', requireAuth, requireCsrf, async (req, res) => {
  const body = req.body || {};
  const action = body.action;
  const userId = req.user.id;
  const now = Math.floor(Date.now() / 1000);

  try {
    if (action === 'new_thread') {
      const title = (body.title || 'New Chat').toString().slice(0, 160);
      const insert = await query(
        'INSERT INTO assistant_threads (user_id, title, created_at, updated_at) VALUES ($1, $2, $3, $4) RETURNING id, title, created_at, updated_at',
        [userId, title, now, now]
      );
      return res.status(201).json({
        thread: insert.rows[0],
        messages: [],
        pending: [],
      });
    }

    if (action === 'send') {
      const threadId = parseInt(body.thread, 10);
      const message = (body.message || '').toString().trim();
      if (!threadId || !message) {
        return res.status(400).json({ error: 'Thread ID and message are required.' });
      }

      // Add user message
      await query(
        'INSERT INTO assistant_messages (user_id, thread_id, role, content, created_at) VALUES ($1, $2, $3, $4, $5)',
        [userId, threadId, 'user', message, now]
      );

      // Simple echo / fallback response for now if AI isn't configured, or query OpenAI compatible
      const sRes = await query('SELECT * FROM assistant_settings WHERE user_id = $1', [userId]);
      const setting = sRes.rows[0];
      let replyContent = 'Assistant ready.';

      if (setting?.base_url) {
        try {
          const aiRes = await fetch(`${setting.base_url.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: setting.model || 'main2',
              messages: [{ role: 'user', content: message }],
            }),
          });
          if (aiRes.ok) {
            const data = await aiRes.json();
            replyContent = data.choices?.[0]?.message?.content || replyContent;
          }
        } catch (e) {
          console.warn('AI call fallback:', e.message);
          replyContent = `Received: "${message}". (AI local server unreachable)`;
        }
      }

      // Add assistant message
      await query(
        'INSERT INTO assistant_messages (user_id, thread_id, role, content, created_at) VALUES ($1, $2, $3, $4, $5)',
        [userId, threadId, 'assistant', replyContent, now]
      );

      await query('UPDATE assistant_threads SET updated_at = $1 WHERE id = $2', [now, threadId]);

      const tRes = await query('SELECT * FROM assistant_threads WHERE id = $1', [threadId]);
      const mRes = await query('SELECT * FROM assistant_messages WHERE thread_id = $1 ORDER BY id ASC', [threadId]);

      return res.json({
        thread: tRes.rows[0],
        status: 'done',
        reply: replyContent,
        steps: [],
        messages: mRes.rows,
        pending: [],
      });
    }

    if (action === 'models') {
      // OpenAI-compatible gateways (9router, Ollama, OpenRouter) list their models at GET {base}/models.
      const baseUrl = String(body.base_url || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\//.test(baseUrl)) return res.status(422).json({ error: { message: 'Enter the API address first.' } });
      const headers = { Accept: 'application/json' };
      if (body.api_key) headers.Authorization = `Bearer ${body.api_key}`;
      let upstream;
      try {
        upstream = await fetch(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(8000) });
      } catch {
        return res.status(502).json({ error: { message: 'Could not reach that address.' } });
      }
      if (!upstream.ok) return res.status(502).json({ error: { message: upstream.status === 401 || upstream.status === 403 ? 'The gateway rejected the API key.' : `The gateway answered ${upstream.status}.` } });
      const listed = await upstream.json().catch(() => ({}));
      const models = (Array.isArray(listed.data) ? listed.data : []).filter((m) => m && typeof m.id === 'string').map((m) => ({ id: m.id, name: m.id }));
      return res.json({ models });
    }

    if (action === 'save') {
      const { provider, model, base_url, confirm_mutations, system_prompt, enabled_tools } = body;
      await query(
        `INSERT INTO assistant_settings (user_id, provider, model, base_url, confirm_mutations, system_prompt, enabled_tools, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
         ON CONFLICT (user_id) DO UPDATE SET
           provider = EXCLUDED.provider,
           model = EXCLUDED.model,
           base_url = EXCLUDED.base_url,
           confirm_mutations = EXCLUDED.confirm_mutations,
           system_prompt = EXCLUDED.system_prompt,
           enabled_tools = EXCLUDED.enabled_tools,
           updated_at = CURRENT_TIMESTAMP`,
        [userId, provider || 'openai_compatible', model || '', base_url || '', confirm_mutations ? 1 : 0, system_prompt || '', Array.isArray(enabled_tools) ? enabled_tools.join(',') : '']
      );
      return res.json({ ok: true });
    }

    res.status(400).json({ error: 'Unknown action.' });
  } catch (err) {
    console.error('Assistant action error:', err);
    res.status(500).json({ error: 'Failed to process assistant request.' });
  }
});
