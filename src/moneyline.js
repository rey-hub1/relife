import { ApiError, dataSourceId, text, toRichText } from './notion.js';

// The MoneyLine wallet ledger, shared by the Notepad-style routes and Credit. Amounts in Notion
// are signed (money out is negative), so a wallet's balance is the sum of its rows.
export const NEUTRAL_CATEGORIES = ['Penyesuaian', 'Transfer'];
const WALLET_ALIASES = {bca: 'BCA', seabank: 'SeaBank', 'sea bank': 'SeaBank', sea: 'SeaBank', ovo: 'OVO', dana: 'Dana', cash: 'Cash', tunai: 'Cash', jago: 'Jago', 'bank jago': 'Jago'};

export function moneyRow(page) {
  const p = page.properties || {};
  const title = Array.isArray(p.Name?.title) ? p.Name.title.map((span) => span?.plain_text ?? '').join('').trim() : '';
  const day = typeof p.Date?.date?.start === 'string' ? p.Date.date.start.slice(0, 10) : null;
  return {
    id: String(page.id ?? ''),
    name: title,
    amount: Number.isFinite(p.Amount?.number) ? p.Amount.number : 0,
    type: p.Type?.select?.name ?? null,
    category: p.Category?.select?.name ?? null,
    wallet: p.wallet?.select?.name ?? null,
    date: day,
    url: String(page.url ?? ''),
  };
}

/** The select options Notion already knows for the ledger, so forms offer real values. */
export async function moneylineOptions(notion, source) {
  const schema = await notion.dataSource(source);
  const names = (property) => (schema.properties?.[property]?.select?.options || []).map((option) => option?.name).filter((name) => typeof name === 'string' && name !== '');
  return { category: names('Category'), wallet: names('wallet') };
}

/** Writes one ledger row. `amount` is always positive here; a Pengeluaran row is stored negative. */
export async function moneylineCreate(notion, source, { name, amount, type, category = 'Lainnya', wallet, date }) {
  const properties = {
    Name: { title: toRichText(text(name, 'name', 300, true)) },
    Amount: { number: type === 'Pengeluaran' ? -amount : amount },
    Type: { select: { name: type } },
    Date: { date: { start: date } },
  };
  if (category) properties.Category = { select: { name: category } };
  if (wallet) properties.wallet = { select: { name: wallet } };
  return moneyRow(await notion.createPage(source, properties));
}

/** Sends a ledger row to the Notion trash; used to undo a write when the unit it belongs to fails. */
export function moneylineTrash(notion, id) {
  return notion.trashPage(id);
}

/** Full rupiah, or a short number meaning thousands when `thousands` is set (chat only). */
export function ledgerAmount(value, field = 'amount', thousands = false) {
  const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
  if (!numeric) throw new ApiError(422, 'validation_error', `${field} is required.`);
  let amount = Math.abs(Number(value));
  if (thousands && amount > 0 && amount < 1000) amount *= 1000;
  // 20 means twenty thousand in shorthand; refusing it here keeps Rp20 out of the ledger.
  if (amount < 100) throw new ApiError(422, 'validation_error', `${field} must be in full rupiah: 20 thousand is 20000, not 20.`);
  if (amount > 1e12) throw new ApiError(422, 'validation_error', 'That amount is too large.');
  return amount;
}

/** A wallet the ledger knows, from an alias or any casing; anything else is refused with the valid list. */
export async function ledgerWallet(notion, source, value, field = 'wallet') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (raw === '') throw new ApiError(422, 'validation_error', `${field} is required.`);
  const known = (await moneylineOptions(notion, source)).wallet;
  const name = WALLET_ALIASES[raw.toLowerCase()] ?? raw;
  const match = known.find((option) => option.toLowerCase() === name.toLowerCase());
  if (match) return match;
  throw new ApiError(422, 'validation_error', `${field} must be one of: ${known.join(', ')}. Ask the user which wallet they mean.`);
}

export const moneylineSource = (notion) => dataSourceId(notion, 'moneyline');
