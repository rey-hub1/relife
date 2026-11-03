import express from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { config } from '../config.js';
import {
  ApiError, blockText, date, dataSourceId, handler, notionConnection, notionDate, notionId,
  onlyFields, paragraph, richText, text, toRichText,
} from '../notion.js';

// Notepad ↔ Notes Database, Task ↔ Task Database, Finance ↔ MoneyLine.
// Node port of notepad-notion.php, task-notion.php and moneyline-notion.php; the
// frontends read `{data}` / `{error:{code,message}}` exactly as before.
export const notionRouter = express.Router();

const PAGE_SIZE = 100;
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date());
const day = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);
const limitParam = (value) => (value === undefined ? PAGE_SIZE : Math.max(1, Math.min(Number.parseInt(value, 10) || PAGE_SIZE, PAGE_SIZE)));

/** GET → `read(req)`; POST → `actions[action](body, req)` after the CSRF check. */
function mount(route, label, read, actions) {
  notionRouter.get(route, requireAuth, handler(label, (req) => read(req)));
  notionRouter.post(route, requireAuth, requireCsrf, handler(label, async (req) => {
    const { action, ...body } = req.body || {};
    const run = actions[action];
    if (!run) throw new ApiError(422, 'validation_error', 'Unknown action.');
    return run(body, req);
  }));
}

// ── Notepad ────────────────────────────────────────────────────────────────
const NOTE_TITLE_MAX = 200;
const noteRow = (page) => {
  let title = '';
  let select = null;
  for (const [name, property] of Object.entries(page.properties || {})) {
    if (!property || typeof property !== 'object') continue;
    if ((name === 'Name' || property.type === 'title') && title === '') title = richText(property.title);
    if ((name === 'Select' || property.type === 'select') && select === null) select = property.select ? String(property.select.name ?? '') : null;
  }
  return {
    id: String(page.id ?? ''), title, select,
    createdTime: page.created_time ?? null, lastEditedTime: page.last_edited_time ?? null, url: String(page.url ?? ''),
  };
};
const noteTitle = (value) => text(value, 'title', 2000, true).replace(/\s+/g, ' ').slice(0, NOTE_TITLE_MAX);
const noteSelect = (value) => {
  if (value === null || value === undefined) return null;
  const select = text(value, 'select', 100);
  return select === '' ? null : select;
};
const noteBody = (value) => (value === null || value === undefined ? '' : text(value, 'body', 20000));
const paragraphs = (body) => body.split(/\r\n?|\n/).filter((line) => line.trim() !== '').map((line) => paragraph(line.trimEnd()));
async function writeBlocks(client, pageId, blocks) {
  for (let i = 0; i < blocks.length; i += 100) await client.appendBlocks(pageId, blocks.slice(i, i + 100));
}

mount('/notepad-notion.php', 'notepad_notion', async (req) => {
  const client = await notionConnection(req.user.id);
  const view = String(req.query.view ?? 'list');
  if (view === 'list') {
    const source = await dataSourceId(client, 'notes');
    const response = await client.queryDataSource(source, { sorts: [{ timestamp: 'created_time', direction: 'descending' }], limit: limitParam(req.query.limit) });
    return { data: { dataSourceId: source, order: 'newest first', notes: (response.results || []).map(noteRow), hasMore: Boolean(response.has_more) } };
  }
  if (view === 'note') {
    const id = notionId(req.query.id);
    const lines = (await client.pageContent(id)).map(blockText).filter((line) => line.trim() !== '');
    const row = noteRow(await client.page(id));
    if (!row.id) row.id = id;
    return { data: { ...row, blocks: lines } };
  }
  throw new ApiError(404, 'not_found', 'Unknown view.');
}, {
  async create(body, req) {
    onlyFields(body, ['title', 'select', 'body']);
    const client = await notionConnection(req.user.id);
    const properties = { Name: { title: toRichText(noteTitle(body.title)) } };
    const select = noteSelect(body.select);
    if (select !== null) properties.Select = { select: { name: select } };
    const blocks = paragraphs(noteBody(body.body));
    // The first 100 blocks go in with the page so a long note is never lost to the children cap.
    const page = await client.createPage(await dataSourceId(client, 'notes'), properties, blocks.slice(0, 100));
    if (blocks.length > 100 && page.id) await writeBlocks(client, page.id, blocks.slice(100));
    return { status: 201, data: noteRow(page) };
  },
  async update(body, req) {
    onlyFields(body, ['id', 'title', 'select', 'body']);
    if (!('title' in body) && !('select' in body) && !('body' in body)) throw new ApiError(422, 'validation_error', 'Send a title, a select or a body to update.');
    const client = await notionConnection(req.user.id);
    const id = notionId(body.id);
    const properties = {};
    if ('title' in body) properties.Name = { title: toRichText(noteTitle(body.title)) };
    if ('select' in body) {
      const select = noteSelect(body.select);
      properties.Select = { select: select === null ? null : { name: select } };
    }
    const page = Object.keys(properties).length ? await client.updatePage(id, properties) : await client.page(id);
    if (!page.id) page.id = id;
    if ('body' in body) {
      // New blocks are appended before the old ones go, so an interrupted write duplicates text instead of losing it.
      const existing = await client.pageContent(id);
      await writeBlocks(client, id, paragraphs(noteBody(body.body)));
      for (const block of existing) if (block.id) await client.deleteBlock(block.id);
    }
    return { data: noteRow(page) };
  },
  async delete(body, req) {
    onlyFields(body, ['id']);
    const client = await notionConnection(req.user.id);
    const id = notionId(body.id);
    const page = await client.trashPage(id);
    return { data: { id: String(page.id ?? id), trashed: true, message: 'Moved to the Notion trash. Notion has no permanent delete here; restore it from Notion if this was a mistake.' } };
  },
});

// ── Task ───────────────────────────────────────────────────────────────────
const taskRow = (page) => {
  let title = '';
  let done = false;
  let dueDate = null;
  let dateValue = null;
  let tipe = null;
  for (const [name, property] of Object.entries(page.properties || {})) {
    if (!property || typeof property !== 'object') continue;
    const type = property.type || '';
    if ((name === 'Name' || type === 'title') && title === '') title = richText(property.title);
    else if (name === 'Done' || type === 'checkbox') done = property.checkbox === true;
    else if (name === 'Due Date') dueDate = day(property.date?.start);
    else if (name === 'Date') dateValue = day(property.date?.start);
    else if (name === 'Tipe' && type === 'select') tipe = property.select?.name || null;
  }
  return { id: String(page.id ?? ''), title, done, dueDate, date: dateValue, tipe, url: String(page.url ?? ''), createdTime: page.created_time ?? null };
};
const taskTitle = (value) => {
  const title = text(value, 'title', 300, true);
  if (title === '') throw new ApiError(422, 'validation_error', 'title is required.');
  return title;
};
const boolean = (value, field) => {
  if (typeof value !== 'boolean') throw new ApiError(422, 'validation_error', `${field} must be true or false.`);
  return value;
};

mount('/task-notion.php', 'task_notion', async (req) => {
  const client = await notionConnection(req.user.id);
  const source = await dataSourceId(client, 'tasks');
  // Habit tasks from earlier days are hidden: the list is the newest tasks, and one a day per habit would bury the rest.
  const sorts = [{ timestamp: 'created_time', direction: 'descending' }];
  const filter = { or: [{ property: 'Tipe', select: { does_not_equal: 'Habit' } }, { property: 'Due Date', date: { on_or_after: todayIso() } }] };
  const response = await client.queryDataSource(source, { filter, sorts, limit: limitParam(req.query.limit) })
    .catch(() => client.queryDataSource(source, { sorts, limit: limitParam(req.query.limit) }));
  const schema = await client.dataSource(source);
  const tipeOptions = (schema.properties?.Tipe?.select?.options || []).map((option) => option?.name).filter((name) => typeof name === 'string' && name !== '');
  return { data: { dataSourceId: source, tasks: (response.results || []).map(taskRow), hasMore: Boolean(response.has_more), tipeOptions } };
}, {
  async create(body, req) {
    onlyFields(body, ['title', 'dueDate', 'tipe']);
    const client = await notionConnection(req.user.id);
    const properties = { Name: { title: toRichText(taskTitle(body.title)) } };
    if ('dueDate' in body) properties['Due Date'] = { date: notionDate(body.dueDate) };
    if (typeof body.tipe === 'string' && body.tipe.trim() !== '') properties.Tipe = { select: { name: text(body.tipe, 'tipe', 100, true) } };
    return { status: 201, data: taskRow(await client.createPage(await dataSourceId(client, 'tasks'), properties)) };
  },
  async update(body, req) {
    onlyFields(body, ['id', 'title', 'done', 'dueDate', 'date', 'tipe']);
    const id = notionId(body.id);
    const properties = {};
    if ('title' in body) properties.Name = { title: toRichText(taskTitle(body.title)) };
    if ('done' in body) properties.Done = { checkbox: boolean(body.done, 'done') };
    if ('dueDate' in body) properties['Due Date'] = { date: notionDate(body.dueDate) };
    if ('date' in body) properties.Date = { date: notionDate(body.date) };
    if ('tipe' in body) properties.Tipe = { select: typeof body.tipe === 'string' && body.tipe.trim() !== '' ? { name: text(body.tipe, 'tipe', 100, true) } : null };
    if (!Object.keys(properties).length) throw new ApiError(422, 'validation_error', 'Send at least one field to update.');
    const client = await notionConnection(req.user.id);
    const page = await client.updatePage(id, properties);
    if (!page.id) page.id = id;
    return { data: taskRow(page) };
  },
  async delete(body, req) {
    onlyFields(body, ['id']);
    const id = notionId(body.id);
    const page = await (await notionConnection(req.user.id)).trashPage(id);
    return { data: { id, trashed: true, url: String(page.url ?? '') } };
  },
});

// ── MoneyLine ──────────────────────────────────────────────────────────────
// A wallet ledger: Amount is SIGNED (money out is negative), so a wallet's balance is the
// sum of Amount over its rows. Penyesuaian (balance corrections) and Transfer (between the
// user's own wallets) move balances but are not real income or spending.
const NEUTRAL = ['Penyesuaian', 'Transfer'];
const TYPES = ['Pengeluaran', 'Pemasukan'];
const MAX_PAGES = 30;
const moneyRow = (page) => {
  const p = page.properties || {};
  return {
    id: String(page.id ?? ''),
    name: richText(p.Name?.title),
    amount: Number.isFinite(p.Amount?.number) ? p.Amount.number : 0,
    type: p.Type?.select?.name ?? null,
    category: p.Category?.select?.name ?? null,
    wallet: p.wallet?.select?.name ?? null,
    date: day(p.Date?.date?.start),
    url: String(page.url ?? ''),
  };
};

async function allMoney(client, source) {
  const rows = [];
  let cursor = null;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const response = await client.queryDataSource(source, { sorts: [{ property: 'Date', direction: 'descending' }], limit: PAGE_SIZE, cursor });
    rows.push(...(response.results || []).map(moneyRow));
    cursor = response.next_cursor;
    if (!response.has_more || typeof cursor !== 'string') break;
  }
  return rows;
}

mount('/moneyline-notion.php', 'moneyline_notion', async (req) => {
  const month = req.query.month === undefined || req.query.month === '' ? todayIso().slice(0, 7) : String(req.query.month);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError(422, 'validation_error', 'month must look like 2026-10.');
  const client = await notionConnection(req.user.id);
  const source = await dataSourceId(client, 'moneyline');
  const rows = await allMoney(client, source);

  const wallets = new Map();
  const byCategory = new Map();
  const entries = [];
  let income = 0;
  let weekIncome = 0;
  let expense = 0;
  // Goals follow income by week: Monday to Sunday in Jakarta, the same window as moneyline_summary() in PHP.
  const jakartaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const monday = new Date(`${jakartaToday}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const weekStart = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() + 6);
  const weekEnd = monday.toISOString().slice(0, 10);
  for (const row of rows) {
    if (row.wallet) wallets.set(row.wallet, (wallets.get(row.wallet) ?? 0) + row.amount);
    if (row.date && row.date >= weekStart && row.date <= weekEnd && !NEUTRAL.includes(row.category) && row.amount >= 0) weekIncome += row.amount;
    if (!row.date || row.date.slice(0, 7) !== month) continue;
    entries.push(row);
    if (NEUTRAL.includes(row.category)) continue;
    if (row.amount >= 0) income += row.amount;
    else {
      expense += -row.amount;
      const key = row.category ?? 'Lainnya';
      byCategory.set(key, (byCategory.get(key) ?? 0) + -row.amount);
    }
  }
  const schema = await client.dataSource(source);
  const names = (property) => (schema.properties?.[property]?.select?.options || []).map((option) => option?.name).filter((name) => typeof name === 'string' && name !== '');
  const walletList = [...wallets].map(([name, balance]) => ({ name, balance })).sort((a, b) => b.balance - a.balance);
  return {
    data: {
      dataSourceId: source, month, wallets: walletList,
      total: walletList.reduce((sum, wallet) => sum + wallet.balance, 0),
      income, weekIncome, weekStart, weekEnd, expense,
      categories: [...byCategory].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
      entries: entries.slice(0, 200),
      options: { category: names('Category'), wallet: names('wallet') },
    },
  };
}, {
  /** The form sends a positive amount and a type; Notion stores money out as negative. */
  async create(body, req) {
    onlyFields(body, ['name', 'amount', 'type', 'category', 'wallet', 'date']);
    const name = text(body.name ?? '', 'name', 300, true);
    if (!TYPES.includes(body.type)) throw new ApiError(422, 'validation_error', `type must be one of: ${TYPES.join(', ')}`);
    const amount = body.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1e15) throw new ApiError(422, 'validation_error', 'amount must be a positive number.');
    const when = date(body.date ?? todayIso(), 'date') ?? todayIso();
    const properties = {
      Name: { title: toRichText(name) },
      Amount: { number: body.type === 'Pengeluaran' ? -amount : amount },
      Type: { select: { name: body.type } },
      Date: { date: { start: when } },
    };
    for (const [field, property] of [['category', 'Category'], ['wallet', 'wallet']]) {
      if (typeof body[field] === 'string' && body[field].trim() !== '') properties[property] = { select: { name: text(body[field], field, 100, true) } };
    }
    const client = await notionConnection(req.user.id);
    return { status: 201, data: moneyRow(await client.createPage(await dataSourceId(client, 'moneyline'), properties)) };
  },
  async delete(body, req) {
    onlyFields(body, ['id']);
    const id = notionId(body.id);
    const page = await (await notionConnection(req.user.id)).trashPage(id);
    return { data: { id, trashed: true, url: String(page.url ?? '') } };
  },
});
