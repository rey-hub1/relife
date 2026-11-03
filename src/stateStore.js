import crypto from 'node:crypto';
import { withTransaction, query } from './db.js';

export function sha256(str) {
  return crypto.createHash('sha256').update(str || '').digest('hex');
}

export class StateStore {
  constructor(userId = 1) {
    this.userId = userId;
  }

  async getRaw(key) {
    const res = await query(
      'SELECT state_value FROM app_state WHERE user_id = $1 AND state_key = $2',
      [this.userId, key]
    );
    return res.rows.length ? res.rows[0].state_value : null;
  }

  async getAll() {
    const res = await query(
      'SELECT state_key, state_value FROM app_state WHERE user_id = $1',
      [this.userId]
    );
    const data = {};
    const revisions = {};
    for (const row of res.rows) {
      if (row.state_key === 'private_tmdb_secret_v1') continue;
      data[row.state_key] = row.state_value;
      revisions[row.state_key] = sha256(row.state_value);
    }
    return { data, revisions };
  }

  async compareAndSwap(key, value, revision) {
    return await withTransaction(async (client) => {
      // Ensure row exists (UPSERT placeholder)
      const insert = await client.query(
        'INSERT INTO app_state (user_id, state_key, state_value) VALUES ($1, $2, $3) ON CONFLICT (user_id, state_key) DO NOTHING',
        [this.userId, key, '']
      );
      const created = insert.rowCount === 1;

      // Lock row
      const select = await client.query(
        'SELECT state_value FROM app_state WHERE user_id = $1 AND state_key = $2 FOR UPDATE',
        [this.userId, key]
      );

      const current = select.rows.length ? select.rows[0].state_value : '';
      const actual = created ? null : sha256(current);

      if (actual !== revision) {
        const error = new Error('Saved data changed elsewhere. Reload before editing again.');
        error.status = 409;
        error.code = 'state_conflict';
        throw error;
      }

      await client.query(
        'UPDATE app_state SET state_value = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2 AND state_key = $3',
        [value, this.userId, key]
      );

      return sha256(value);
    });
  }
}
