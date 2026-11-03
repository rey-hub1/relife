import { query } from './db.js';
import { config } from './config.js';
import { ApiError, dataSourceId, notionConnection, onlyFields, text, date as validDate, toRichText } from './notion.js';
import { ledgerAmount, ledgerWallet, moneylineCreate, moneylineOptions, moneylineTrash, moneylineSource } from './moneyline.js';

// Finance → Credit. Debts live in the Notion database "Hutang & Piutang": one row per debt, and
// that row is the only record of it. Every money movement also writes a MoneyLine row. A write
// that spans both runs as one unit: if a later step fails, the earlier ones are undone.
// Recurring bills stay in Postgres (assistant_recurring).
//
// Node port of lib/credit.php, lib/assistant_debts.php and lib/assistant_recurring.php.
// The WhatsApp reminder is not ported: the Credit page has no button for it.

const DIRECTIONS = ['owed_to_me', 'i_owe', 'i_owe_goods'];
const DIRECTION_LABEL = { owed_to_me: 'Mereka utang ke saya', i_owe: 'Saya utang', i_owe_goods: 'Beli belum bayar' };
const DIRECTION_OF = Object.fromEntries(Object.entries(DIRECTION_LABEL).map(([code, label]) => [label, code]));
const STATUS_OPEN = 'Belum lunas';
const STATUS_PAID = 'Lunas';
const CATEGORIES = ['Tagihan', 'Makan', 'Transport', 'Belanja', 'Lainnya'];
const RECURRING_CATEGORY = { makan: 'Makan', makanan: 'Makan', jajan: 'Makan', kopi: 'Makan', transport: 'Transport', transportasi: 'Transport', bensin: 'Transport', belanja: 'Belanja', tagihan: 'Tagihan', lainnya: 'Lainnya' };
const DUPLICATE_WINDOW_MS = 600000;

const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date());
const clean = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const keyOf = (person) => clean(person).toLowerCase();
const plain = (rich) => (Array.isArray(rich) ? rich.map((span) => span?.plain_text ?? '').join('').trim() : '');

/** Indonesian mobile numbers as WhatsApp wants them: country code 62, digits only. */
export function waPhone(raw) {
  let digits = String(raw ?? '').replace(/[^0-9]/g, '');
  if (digits === '') return '';
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `62${digits}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function pickDirection(value, required) {
  const direction = typeof value === 'string' ? value.trim() : '';
  if (direction === '') {
    if (required) throw new ApiError(422, 'validation_error', `direction must be one of: ${DIRECTIONS.join(', ')}.`);
    return '';
  }
  if (!DIRECTIONS.includes(direction)) throw new ApiError(422, 'validation_error', `direction must be one of: ${DIRECTIONS.join(', ')}.`);
  return direction;
}

/** The ledger row to write for a debt movement; kept in one place so add, paid and delete agree. */
function ledgerEntry(kind, direction, person) {
  const borrow = direction === 'i_owe';
  if (kind === 'add') return { name: borrow ? `Pinjam dari ${person}` : `Talangin ${person}`, type: borrow ? 'Pemasukan' : 'Pengeluaran' };
  if (kind === 'paid') {
    if (direction === 'owed_to_me') return { name: `Pelunasan utang ${person}`, type: 'Pemasukan' };
    return { name: `${direction === 'i_owe_goods' ? 'Bayar utang barang ke' : 'Bayar utang ke'} ${person}`, type: 'Pengeluaran' };
  }
  return borrow ? { name: `Batal pinjam dari ${person}`, type: 'Pengeluaran' } : { name: `Batal talangin ${person}`, type: 'Pemasukan' };
}

/** A debt row as the app uses it, read from one Notion page. */
function debtFromPage(page) {
  const p = page.properties || {};
  return {
    id: String(page.id),
    person: plain(p.Name?.title),
    key: plain(p.Key?.rich_text),
    direction: DIRECTION_OF[p.Direction?.select?.name] ?? '',
    amount: Number(p.Amount?.number ?? 0),
    original: Number(p.Original?.number ?? 0),
    note: plain(p.Note?.rich_text),
    dueDate: String(p['Due date']?.date?.start ?? '').slice(0, 10),
    wallet: p.Wallet?.select?.name ?? '',
    phone: plain(p.Phone?.rich_text).replace(/[^0-9]/g, ''),
    status: p.Status?.select?.name === STATUS_PAID ? 'paid' : 'open',
  };
}

/** Narrows debts to one side. A person on both sides must be asked about. */
function oneSide(rows, given, person) {
  if (given) return rows.filter((row) => (given === 'owed_to_me' ? row.direction === 'owed_to_me' : row.direction !== 'owed_to_me'));
  if (new Set(rows.map((row) => row.direction === 'owed_to_me')).size > 1) {
    throw new ApiError(422, 'validation_error', `${person} is on both sides: they owe the user and the user owes them. Ask the user which one, then pass direction.`);
  }
  return rows;
}

/** The Notion properties of a debt. Every property is written, so the row always shows the whole debt. */
function debtProperties(row) {
  return {
    Name: { title: toRichText(row.person) },
    Key: { rich_text: toRichText(row.key) },
    Direction: { select: { name: DIRECTION_LABEL[row.direction] } },
    Amount: { number: row.amount },
    Original: { number: row.original },
    Note: { rich_text: row.note ? toRichText(row.note) : [] },
    'Due date': { date: row.dueDate ? { start: row.dueDate } : null },
    Wallet: { select: row.wallet ? { name: row.wallet } : null },
    Status: { select: { name: row.status === 'paid' ? STATUS_PAID : STATUS_OPEN } },
    Phone: { rich_text: row.phone ? toRichText(`+${row.phone}`) : [] },
  };
}

/** Runs writes against Notion and MoneyLine as one unit. `undo` steps run in reverse on failure. */
async function unit(work) {
  const undo = [];
  try {
    return await work(undo);
  } catch (error) {
    for (const step of undo.reverse()) {
      try { await step(); } catch (undoError) { console.error('Credit undo failed:', undoError.message); }
    }
    throw error;
  }
}

/** Every page matching a filter, following Notion's cursor. */
async function allPages(notion, source, filter) {
  const pages = [];
  let cursor = null;
  for (let i = 0; i < 20; i += 1) {
    const response = await notion.queryDataSource(source, { filter, sorts: [{ timestamp: 'created_time', direction: 'ascending' }], limit: 100, cursor });
    pages.push(...(response.results || []));
    cursor = response.has_more ? response.next_cursor : null;
    if (!cursor) break;
  }
  return pages;
}

/** Open debts, optionally narrowed to one person. */
async function openDebts(notion, source, key = '') {
  const and = [{ property: 'Status', select: { equals: STATUS_OPEN } }];
  if (key !== '') and.push({ property: 'Key', rich_text: { equals: key } });
  return (await allPages(notion, source, { and })).map(debtFromPage);
}

/** The Notion connection and the data sources every debt write needs. */
async function debtsContext(userId) {
  const notion = await notionConnection(userId);
  return { notion, ledger: await moneylineSource(notion), debts: await dataSourceId(notion, 'debts') };
}

export async function creditState(userId) {
  let debts = [];
  let wallets = [];
  let notice = '';
  try {
    const { notion, ledger, debts: source } = await debtsContext(userId);
    debts = (await openDebts(notion, source)).map((row) => ({
      id: row.id, person: row.person, side: row.direction === 'owed_to_me' ? 'owed' : 'owe', direction: row.direction,
      amount: row.amount, original: row.original, note: row.note, dueDate: row.dueDate, wallet: row.wallet, phone: row.phone,
    }));
    wallets = (await moneylineOptions(notion, ledger)).wallet;
  } catch (error) {
    notice = error instanceof ApiError ? error.message : 'Notion is unavailable right now, so debts and wallets cannot be shown.';
  }
  const recurring = (await query('SELECT * FROM assistant_recurring WHERE user_id = $1 ORDER BY day_of_month, name', [userId])).rows.map((row) => ({
    name: row.name, amount: Number(row.amount), wallet: row.wallet, category: row.category, day: row.day_of_month, active: row.active === 1, lastCharged: row.last_charged,
  }));
  return { debts, recurring, wallets, notice, categories: CATEGORIES };
}

async function debtAdd(userId, input) {
  onlyFields(input, ['person', 'direction', 'amount', 'wallet', 'note', 'due_date', 'phone']);
  const person = text(input.person, 'person', 160, true);
  const key = keyOf(person);
  const direction = pickDirection(input.direction, true);
  const amount = ledgerAmount(input.amount, 'amount', false);
  const note = direction === 'owed_to_me' ? '' : clean(input.note).slice(0, 120);
  const dueDate = typeof input.due_date === 'string' && input.due_date.trim() !== '' ? (validDate(input.due_date, 'due_date') ?? '') : '';
  let phone = '';
  if (typeof input.phone === 'string' && input.phone.trim() !== '') {
    phone = waPhone(input.phone);
    if (phone === '') throw new ApiError(422, 'validation_error', 'That phone number does not look right. Copy it exactly as the user wrote it.');
  }
  const moves = direction !== 'i_owe_goods';
  const { notion, ledger, debts } = await debtsContext(userId);
  const wallet = moves ? await ledgerWallet(notion, ledger, input.wallet, 'wallet') : '';

  // The same debt twice within ten minutes is almost always a repeated message.
  const recent = await allPages(notion, debts, { and: [
    { property: 'Key', rich_text: { equals: key } },
    { property: 'Direction', select: { equals: DIRECTION_LABEL[direction] } },
    { property: 'Original', number: { equals: amount } },
    { timestamp: 'created_time', created_time: { on_or_after: new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString() } },
  ] });
  if (recent.length > 0) return { saved: false, duplicate: true, message: `The same debt for ${person} was just recorded, so it was not recorded twice.` };

  // A phone given earlier for this person applies to the new debt too.
  if (phone === '') {
    const known = await allPages(notion, debts, { and: [{ property: 'Key', rich_text: { equals: key } }, { property: 'Phone', rich_text: { is_not_empty: true } }] });
    phone = known.length ? debtFromPage(known[0]).phone : '';
  }

  return unit(async (undo) => {
    const page = await notion.createPage(debts, debtProperties({ person, key, direction, amount, original: amount, note, dueDate, wallet, status: 'open', phone }));
    undo.push(() => notion.trashPage(page.id));
    if (moves) {
      const entry = ledgerEntry('add', direction, person);
      const row = await moneylineCreate(notion, ledger, { name: entry.name, amount, type: entry.type, wallet, date: todayIso() });
      undo.push(() => moneylineTrash(notion, row.id));
    }
    return {
      saved: true, id: page.id, person, direction, amount, note, due_date: dueDate, wallet, balance_moved: moves, has_phone: phone !== '',
      message: moves ? `The balance of ${wallet} was updated.` : 'No money moved, so no balance was changed.',
    };
  });
}

async function debtPaid(userId, input) {
  onlyFields(input, ['person', 'direction', 'amount', 'wallet']);
  const given = pickDirection(input.direction, false);
  const key = keyOf(text(input.person, 'person', 160, true));
  const { notion, ledger, debts } = await debtsContext(userId);
  const rows = oneSide(await openDebts(notion, debts, key), given, input.person);
  if (rows.length === 0) return { saved: false, message: `There is no open debt for ${input.person}.` };
  const direction = rows[0].direction;
  const person = rows[0].person;
  const totalOpen = rows.reduce((sum, row) => sum + row.amount, 0);

  const wallet = await ledgerWallet(notion, ledger, input.wallet, 'wallet');
  const hasAmount = typeof input.amount === 'number' || (typeof input.amount === 'string' && input.amount.trim() !== '');
  const requested = hasAmount && Number(input.amount) !== 0 ? ledgerAmount(input.amount, 'amount', false) : 0;
  // No amount settles everything; an amount at or above what is open does too. Oldest first.
  const paid = requested <= 0 || requested >= totalOpen ? totalOpen : requested;
  const excess = requested > totalOpen ? requested - totalOpen : 0;

  return unit(async (undo) => {
    let left = paid;
    for (const row of rows) {
      if (left <= 0) break;
      const applied = Math.min(left, row.amount);
      const remaining = row.amount - applied;
      left -= applied;
      const status = remaining <= 0 ? STATUS_PAID : STATUS_OPEN;
      await notion.updatePage(row.id, { Amount: { number: remaining }, Status: { select: { name: status } } });
      undo.push(() => notion.updatePage(row.id, { Amount: { number: row.amount }, Status: { select: { name: STATUS_OPEN } } }));
    }
    const entry = ledgerEntry('paid', direction, person);
    const ledgerRow = await moneylineCreate(notion, ledger, { name: entry.name, amount: paid, type: entry.type, wallet, date: todayIso() });
    undo.push(() => moneylineTrash(notion, ledgerRow.id));
    const remaining = totalOpen - paid;
    return {
      saved: true, person, direction, paid, remaining, settled: remaining <= 0, wallet,
      money: direction === 'owed_to_me' ? 'in' : 'out', excess,
      message: excess > 0 ? `More than the open amount was given; the extra ${excess} was not recorded anywhere.` : null,
    };
  });
}

async function debtDelete(userId, input) {
  onlyFields(input, ['person', 'direction']);
  const key = keyOf(text(input.person, 'person', 160, true));
  const { notion, ledger, debts } = await debtsContext(userId);
  const rows = oneSide(await openDebts(notion, debts, key), pickDirection(input.direction, false), input.person);
  if (rows.length === 0) return { deleted: 0, message: `There is nothing to delete for ${input.person}.` };
  const person = rows[0].person;

  // Only a debt still open that once moved money has anything to give back.
  const reversals = rows.filter((row) => row.direction !== 'i_owe_goods' && row.wallet !== '' && row.amount > 0)
    .map((row) => ({ direction: row.direction, wallet: row.wallet, amount: row.amount }));

  return unit(async (undo) => {
    for (const row of rows) {
      await notion.trashPage(row.id);
      undo.push(() => notion.call('PATCH', `/pages/${encodeURIComponent(row.id)}`, { in_trash: false }));
    }
    for (const reversal of reversals) {
      const entry = ledgerEntry('undo', reversal.direction, person);
      const ledgerRow = await moneylineCreate(notion, ledger, { name: entry.name, amount: reversal.amount, type: entry.type, wallet: reversal.wallet, date: todayIso() });
      undo.push(() => moneylineTrash(notion, ledgerRow.id));
    }
    return {
      deleted: rows.length, person, scope: 'open',
      balance_restored: reversals.reduce((sum, reversal) => sum + reversal.amount, 0),
      wallets: [...new Set(reversals.map((reversal) => reversal.wallet))],
      message: reversals.length === 0 ? 'No balance was touched: those records never moved money, or were already settled.' : 'The balance was put back.',
    };
  });
}

async function debtPhone(userId, input) {
  onlyFields(input, ['person', 'phone']);
  const phone = waPhone(input.phone);
  if (phone === '') throw new ApiError(422, 'validation_error', 'That phone number could not be read. Ask the user to type it.');
  const key = keyOf(text(input.person, 'person', 160, true));
  const { notion, debts } = await debtsContext(userId);
  const rows = await openDebts(notion, debts, key);
  if (rows.length === 0) return { saved: false, message: `There is no open debt for ${input.person}, so the number was not attached. Record the debt first.` };
  return unit(async (undo) => {
    for (const row of rows) {
      await notion.updatePage(row.id, { Phone: { rich_text: toRichText(`+${phone}`) } });
      undo.push(() => notion.updatePage(row.id, { Phone: { rich_text: row.phone ? toRichText(`+${row.phone}`) : [] } }));
    }
    return { saved: true, person: rows[0].person, phone: `+${phone}`, debts: rows.length };
  });
}

async function recurringAdd(userId, input) {
  onlyFields(input, ['name', 'amount', 'wallet', 'day_of_month', 'category']);
  const name = text(input.name, 'name', 160, true);
  const key = keyOf(name);
  const day = Number.isFinite(Number(input.day_of_month)) && input.day_of_month !== '' ? Math.round(Number(input.day_of_month)) : 0;
  if (day < 1 || day > 31) throw new ApiError(422, 'validation_error', 'day_of_month must be 1 to 31: on which day of the month is it charged?');
  const variable = input.amount !== undefined && input.amount !== '' && Number(input.amount) === 0;
  const amount = variable ? 0 : ledgerAmount(input.amount, 'amount', false);
  const category = RECURRING_CATEGORY[clean(input.category).toLowerCase()] ?? 'Tagihan';
  const { notion, ledger } = await debtsContext(userId);
  const wallet = await ledgerWallet(notion, ledger, input.wallet, 'wallet');
  const exists = await query('SELECT COUNT(*) AS n FROM assistant_recurring WHERE user_id = $1 AND name_key = $2', [userId, key]);
  if (Number(exists.rows[0].n) > 0) return { saved: false, duplicate: true, message: `${name} is already on the list, so it was not added twice. To change the amount or the day, stop the old one and add it again.` };
  await query("INSERT INTO assistant_recurring (user_id, name, name_key, amount, wallet, category, day_of_month, active, last_charged, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, '', $8)", [userId, name, key, amount, wallet, category, day, Date.now()]);
  return { saved: true, name, amount, wallet, category, day_of_month: day };
}

async function recurringSetActive(userId, name, active) {
  const updated = await query('UPDATE assistant_recurring SET active = $1 WHERE user_id = $2 AND name_key = $3', [active ? 1 : 0, userId, keyOf(name)]);
  if (updated.rowCount === 0) return { saved: false, message: `No recurring bill is named "${name}". List them first.` };
  return { saved: true, name, active };
}

async function recurringDelete(userId, name) {
  const removed = await query('DELETE FROM assistant_recurring WHERE user_id = $1 AND name_key = $2', [userId, keyOf(name)]);
  if (removed.rowCount === 0) return { deleted: false, message: `No recurring bill is named "${name}".` };
  return { deleted: true, name };
}

export async function creditAction(userId, action, body) {
  switch (action) {
    case 'debt_add': return debtAdd(userId, body);
    case 'debt_paid': return debtPaid(userId, body);
    case 'debt_delete': return debtDelete(userId, body);
    case 'debt_phone': return debtPhone(userId, body);
    case 'recurring_add': return recurringAdd(userId, body);
    case 'recurring_stop': onlyFields(body, ['name']); return recurringSetActive(userId, text(body.name, 'name', 160, true), false);
    case 'recurring_resume': onlyFields(body, ['name']); return recurringSetActive(userId, text(body.name, 'name', 160, true), true);
    case 'recurring_delete': onlyFields(body, ['name']); return recurringDelete(userId, text(body.name, 'name', 160, true));
    default: throw new ApiError(422, 'validation_error', 'Unknown action.');
  }
}

/** The day of this month a bill falls due, clamped to the month's last day. */
function dueDay(row, today) {
  const [year, number] = today.slice(0, 7).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Math.min(Number(row.day_of_month), lastDay);
}

/** Due date of a recurring bill this month, or null. A missed month is not back-filled. */
export function recurringDueDate(row, today) {
  if (row.active !== 1 || Number(row.amount) <= 0) return null;
  const month = today.slice(0, 7);
  if (row.last_charged === month) return null;
  if (Number(today.slice(8, 10)) < dueDay(row, today)) return null;
  return `${month}-${String(dueDay(row, today)).padStart(2, '0')}`;
}

/** Writes this month's ledger row for every bill due. Each bill is claimed first, so re-running is safe. */
export async function chargeRecurringDue(userId, { dryRun = false } = {}) {
  const today = todayIso();
  const report = { charged: [], reminders: [], failed: [] };
  const { rows } = await query('SELECT * FROM assistant_recurring WHERE user_id = $1 AND active = 1 ORDER BY day_of_month, id', [userId]);
  let context = null;
  for (const row of rows) {
    if (Number(row.amount) <= 0) {
      // A variable bill is never written; it is only named on its due day.
      if (Number(today.slice(8, 10)) === dueDay(row, today)) report.reminders.push(row.name);
      continue;
    }
    const due = recurringDueDate(row, today);
    if (due === null) continue;
    if (dryRun) { report.charged.push(`${row.name} Rp${Number(row.amount)} (${row.wallet}, ${due}) [dry run]`); continue; }
    const claim = await query('UPDATE assistant_recurring SET last_charged = $1 WHERE id = $2 AND user_id = $3 AND last_charged <> $1', [today.slice(0, 7), row.id, userId]);
    if (claim.rowCount !== 1) continue;
    try {
      context ??= await debtsContext(userId);
      await moneylineCreate(context.notion, context.ledger, { name: row.name, amount: Number(row.amount), type: 'Pengeluaran', category: row.category, wallet: row.wallet, date: due });
      report.charged.push(`${row.name} Rp${Number(row.amount)} (${row.wallet}, ${due})`);
    } catch (error) {
      await query('UPDATE assistant_recurring SET last_charged = $1 WHERE id = $2 AND user_id = $3', [row.last_charged, row.id, userId]);
      report.failed.push(`${row.name}: ${error.message}`);
    }
  }
  return report;
}

