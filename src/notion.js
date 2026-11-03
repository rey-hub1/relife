import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from './db.js';

// Shared plumbing for the LifeOS apps that talk to Notion (Notepad, Task, MoneyLine).
// Node port of lib/secret_box.php, lib/notion_client.php and lib/notion_app.php: the
// sealed secrets in assistant_settings are the same rows the PHP app wrote.

export const NOTION_DEFAULT_VERSION = '2025-09-03';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** An error the routes turn into `{error:{code,message}}` with this HTTP status. */
export class ApiError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ── secret box (AES-256-GCM, "v1:" + base64(iv[12] | tag[16] | ciphertext)) ──
let boxKey = null;
function secretBoxKey() {
  if (boxKey) return boxKey;
  const configured = process.env.RELIFE_SECRET_KEY || process.env.LIFEOS_SECRET_KEY || '';
  if (configured !== '') return (boxKey = crypto.createHash('sha256').update(configured).digest());
  // Same fallback as PHP: a generated key kept beside the attachment files.
  const directory = path.join(path.dirname(ROOT), `.lifeos-files-${crypto.createHash('sha256').update(ROOT).digest('hex').slice(0, 12)}`);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const keyPath = path.join(directory, '.secret-key');
  if (!fs.existsSync(keyPath)) {
    try { fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('base64'), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stored = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64');
  if (stored.length !== 32) throw new Error('Secret key file is invalid.');
  return (boxKey = stored);
}

export function secretSeal(plain, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretBoxKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return 'v1:' + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function secretOpen(sealed, context) {
  if (typeof sealed !== 'string' || !sealed.startsWith('v1:')) return null;
  const raw = Buffer.from(sealed.slice(3), 'base64');
  if (raw.length < 28) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretBoxKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    decipher.setAAD(Buffer.from(context));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** The Notion connection for a user: saved settings first, then the environment. */
export async function notionConnection(userId) {
  const { rows } = await query('SELECT notion_secret, notion_version FROM assistant_settings WHERE user_id = $1', [userId]);
  const row = rows[0] || {};
  const token = (row.notion_secret && secretOpen(row.notion_secret, `lifeos-assistant|${userId}|notion`)) || process.env.LIFEOS_NOTION_TOKEN || '';
  if (!token) throw new ApiError(409, 'notion_not_configured', 'Notion is not connected. Add an integration token in Settings → Assistant.');
  return new NotionClient(token, row.notion_version || process.env.LIFEOS_NOTION_VERSION || NOTION_DEFAULT_VERSION);
}

export class NotionClient {
  constructor(token, version = NOTION_DEFAULT_VERSION) {
    this.token = token;
    this.version = version;
  }

  async call(method, apiPath, payload) {
    let response;
    try {
      response = await fetch(`https://api.notion.com/v1${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Notion-Version': this.version,
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new ApiError(502, 'notion_failed', 'Could not reach Notion. Check the connection and try again.');
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data && typeof data === 'object') return data;
    const detail = String(data?.message ?? '').trim().slice(0, 240).replaceAll(this.token, '[token]');
    const message = {
      401: 'Notion rejected the token, or the page was not shared with the integration.',
      403: 'Notion rejected the token, or the page was not shared with the integration.',
      404: 'Notion could not find that page, database or data source.',
      429: 'Notion is rate limiting this token. Try again shortly.',
    }[response.status] || `Notion returned an error (HTTP ${response.status}).`;
    throw new ApiError(502, 'notion_failed', detail ? `${message} ${detail}` : message);
  }

  async search(text = '', object = null, limit = 20) {
    const payload = { page_size: Math.max(1, Math.min(limit, 100)) };
    if (text) payload.query = text;
    // 2025-09-03 replaced the "database" search filter with "data_source".
    if (object) payload.filter = { value: object, property: 'object' };
    const data = await this.call('POST', '/search', payload);
    return (data.results || []).filter((item) => item && typeof item === 'object');
  }

  page(id) { return this.call('GET', `/pages/${encodeURIComponent(id)}`); }
  updatePage(id, properties) { return this.call('PATCH', `/pages/${encodeURIComponent(id)}`, { properties }); }
  trashPage(id) { return this.call('PATCH', `/pages/${encodeURIComponent(id)}`, { in_trash: true }); }
  dataSource(id) { return this.call('GET', `/data_sources/${encodeURIComponent(id)}`); }
  appendBlocks(id, children) { return this.call('PATCH', `/blocks/${encodeURIComponent(id)}/children`, { children }); }
  deleteBlock(id) { return this.call('DELETE', `/blocks/${encodeURIComponent(id)}`); }

  createPage(dataSourceId, properties, children = []) {
    const payload = { parent: { type: 'data_source_id', data_source_id: dataSourceId }, properties };
    if (children.length) payload.children = children;
    return this.call('POST', '/pages', payload);
  }

  /** One page of a data source query. */
  queryDataSource(dataSourceId, { filter = null, sorts = [], limit = 50, cursor = null } = {}) {
    const payload = { page_size: Math.max(1, Math.min(limit, 100)) };
    if (filter) payload.filter = filter;
    if (sorts.length) payload.sorts = sorts;
    if (cursor) payload.start_cursor = cursor;
    return this.call('POST', `/data_sources/${encodeURIComponent(dataSourceId)}/query`, payload);
  }

  /** Block children as lines, following the cursor up to `limit` blocks. */
  async pageContent(id, limit = 200) {
    const blocks = [];
    let cursor = null;
    while (blocks.length < limit) {
      const q = `?page_size=${Math.min(100, limit - blocks.length)}${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`;
      const data = await this.call('GET', `/blocks/${encodeURIComponent(id)}/children${q}`);
      blocks.push(...(data.results || []).filter((block) => block && typeof block === 'object'));
      cursor = data.next_cursor;
      if (!data.has_more || typeof cursor !== 'string') break;
    }
    return blocks;
  }
}

export const richText = (spans) => (Array.isArray(spans) ? spans.map((span) => span?.plain_text ?? '').join('').trim() : '');
export const toRichText = (text) => [{ type: 'text', text: { content: String(text).slice(0, 1900) } }];
export const paragraph = (text) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: toRichText(text) } });

export function blockText(block) {
  const type = block.type || '';
  const payload = block[type] || {};
  const text = Array.isArray(payload.rich_text) ? payload.rich_text.map((span) => span?.plain_text ?? '').join('') : '';
  if (type === 'divider') return '---';
  if (type === 'to_do') return `${payload.checked ? '[x] ' : '[ ] '}${text}`;
  if (type === 'child_page' || type === 'child_database') return String(payload.title ?? type);
  return text;
}

function resultTitle(item) {
  if (Array.isArray(item.title)) return item.title.map((span) => span?.plain_text ?? '').join('');
  for (const property of Object.values(item.properties || {})) {
    if (property?.type === 'title' && Array.isArray(property.title)) return property.title.map((span) => span?.plain_text ?? '').join('');
  }
  return '';
}

const SOURCES = {
  notes: { env: 'LIFEOS_NOTION_NOTES_DS', title: 'Notes Database' },
  tasks: { env: 'LIFEOS_NOTION_TASKS_DS', title: 'Task Database' },
  moneyline: { env: 'LIFEOS_NOTION_MONEYLINE_DS', title: 'MoneyLine' },
  debts: { env: 'LIFEOS_NOTION_DEBTS_DS', title: 'Hutang & Piutang' },
};
const ID_PATTERN = /^[0-9a-fA-F-]{32,36}$/;
export const isNotionId = (value) => typeof value === 'string' && ID_PATTERN.test(value.trim());
const sourceCache = new Map();

/** The data source id for a feature: pinned by environment, else found by database title. */
export async function dataSourceId(client, kind) {
  const source = SOURCES[kind];
  const pinned = (process.env[source.env] || '').trim();
  if (pinned) {
    if (!ID_PATTERN.test(pinned)) throw new ApiError(500, 'notion_source_invalid', `The configured Notion data source id for ${kind} is not a valid id.`);
    return pinned;
  }
  const cacheKey = `${client.token.slice(-8)}|${kind}`;
  if (sourceCache.has(cacheKey)) return sourceCache.get(cacheKey);
  const matches = await client.search(source.title, 'data_source', 20);
  const chosen = matches.find((item) => resultTitle(item) === source.title) ?? matches[0];
  if (!chosen || typeof chosen.id !== 'string') {
    throw new ApiError(404, 'notion_source_missing', `Notion has no data source named "${source.title}", or the integration cannot see it. Share the database with your integration, or pin its id with ${source.env}.`);
  }
  sourceCache.set(cacheKey, chosen.id);
  return chosen.id;
}

// ── input helpers (the same rules as lib/api_response.php) ──
export function text(value, field, max = 200, required = false) {
  if (typeof value !== 'string') throw new ApiError(422, 'validation_error', `${field} must be a string.`);
  const trimmed = value.trim();
  if ((required && trimmed === '') || [...trimmed].length > max) throw new ApiError(422, 'validation_error', `${field} is required and must be at most ${max} characters.`);
  return trimmed;
}

export function date(value, field) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new ApiError(422, 'validation_error', `${field} must be a real YYYY-MM-DD date.`);
  }
  return value;
}

export function onlyFields(body, allowed) {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw new ApiError(422, 'validation_error', `Unknown field: ${key}`);
  }
}

export const notionDate = (value) => {
  const day = date(value, 'date');
  return day ? { start: day } : null;
};

export function notionId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!ID_PATTERN.test(id)) throw new ApiError(422, 'validation_error', 'A valid Notion id is required.');
  return id;
}

/** Wraps a handler: `{data}` on success, `{error:{code,message,details}}` on failure. */
export function handler(label, fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const result = await fn(req);
      res.status(result.status ?? 200).json({ data: result.data });
    } catch (error) {
      if (error instanceof ApiError) return res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
      console.error(`LifeOS ${label} failed:`, error);
      res.status(503).json({ error: { code: `${label}_failed`, message: 'Notion is unavailable right now. Please try again.', details: {} } });
    }
  };
}
