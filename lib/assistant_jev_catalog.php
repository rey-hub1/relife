<?php

declare(strict_types=1);

/**
 * Everything the assistant finishes without a language model, in one place. The dispatcher
 * reads `kind` from here, and the /dev page is drawn from the same list, so what the page
 * says is what the code does.
 *
 * kind: read (never asks), write (held back in Everything mode), money (a write at Jev's
 * risk score of 2, also skipped when the tool itself would wait for a click).
 */
const JEV_CATALOG = [
    'record_expense' => ['group' => 'Ledger', 'kind' => 'write', 'title' => 'Log an expense', 'does' => 'Writes one Pengeluaran row to MoneyLine with Jev\'s category.', 'examples' => ['20 beli kopken jago', 'beli bensin 25rb cash'], 'llm' => 'No wallet in the text, a lending word (talangin, utang, patungan), doubt about the amount, or Jev unsure it already happened.'],
    'record_income' => ['group' => 'Ledger', 'kind' => 'write', 'title' => 'Log income', 'does' => 'Writes one Pemasukan row to MoneyLine.', 'examples' => ['gaji 1,5jt bca', 'dikasih 50rb dana'], 'llm' => 'Same as an expense.'],
    'check_balance' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Wallet balances', 'does' => 'Reads every wallet, or the one named, with the total.', 'examples' => ['duit gue masih berapa di semua dompet', 'saldo di jago berapa'], 'llm' => 'Ledger cannot be read.'],
    'query_expense' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Spending by period', 'does' => 'Total, top categories and biggest item for a period, optionally for one wallet or category, or an itemised list.', 'examples' => ['hari ini keluar berapa', 'bulan ini abis berapa buat makan', 'rincian pengeluaran minggu ini'], 'llm' => 'No period named, or a judgement word (paling, boros, hemat, banding, rata).'],
    'recent_transactions' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Latest ledger entries', 'does' => 'Lists the most recent entries, 5 by default or the number asked for.', 'examples' => ['5 transaksi terakhir', 'transaksi terakhir gue apa aja'], 'llm' => 'Ledger cannot be read.'],
    'list_debts' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Open debts', 'does' => 'Who owes you and whom you owe, open amounts and totals.', 'examples' => ['siapa aja yang belum bayar gue', 'utang gue berapa total'], 'llm' => 'Never: reading is covered. Changing a debt is Debts and payments.'],
    'list_recurring' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Subscriptions and bills', 'does' => 'Active and paused recurring bills with the monthly total.', 'examples' => ['langganan gue apa aja', 'tagihan rutin bulanan'], 'llm' => 'Never: reading is covered. Changing one is Subscriptions and bills.'],
    'list_tasks' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Tasks', 'does' => 'Open tasks, overdue tasks, or tasks due on a named date.', 'examples' => ['task gue apa aja', 'ada yang telat ga', 'task besok'], 'llm' => 'Complex filters, date ranges, or analysis.'],
    'daily_summary' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Today at a glance', 'does' => 'Open, late and due-today task counts, the urgent ones, and habit progress.', 'examples' => ['ada apa aja hari ini', 'apa yang perlu gue kerjain hari ini'], 'llm' => 'Never: covered.'],
    'list_habits' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Habits today', 'does' => 'Each habit and whether it is done today.', 'examples' => ['habit gue hari ini gimana'], 'llm' => 'Never: covered.'],
    'list_goals' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Goals and progress', 'does' => 'Lists active goals with recorded progress and deadlines, or archived goals when requested.', 'examples' => ['goal gue apa aja', 'progres goals gue', 'goal yang diarsipkan'], 'llm' => 'Specific goals, comparisons, recommendations, or unavailable data.'],
    'list_notes' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'List notes', 'does' => 'Lists visible sticky note titles and short previews.', 'examples' => ['catatan gue apa aja', 'lihat semua notes'], 'llm' => 'Searches, specific notes, analysis, or unavailable data.'],
    'list_schedule' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Schedule', 'does' => 'Timed events for a day, this week, or the next 7 days, from Notion.', 'examples' => ['jadwal besok apa', 'agenda minggu ini'], 'llm' => 'Notion cannot be read.'],
    'check_package' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Package status', 'does' => 'Asks the courier about every tracked package, or lists them when asked "apa aja".', 'examples' => ['cek paket gue', 'paket apa aja yang lagi jalan'], 'llm' => 'The courier key is missing.'],
    'search_notes' => ['group' => 'Reads', 'kind' => 'read', 'title' => 'Search notes', 'does' => 'Finds sticky notes whose title or body contains the words after "tentang".', 'examples' => ['cari note tentang skripsi', 'cariin catatan kopi'], 'llm' => 'No search text could be pulled out.'],
    'open_page' => ['group' => 'Pages and timer', 'kind' => 'read', 'title' => 'Open a page', 'does' => 'Moves the browser to the page the message names.', 'examples' => ['buka halaman notes', 'pindah ke kanban'], 'llm' => 'No page, or more than one, is named.'],
    'start_focus' => ['group' => 'Pages and timer', 'kind' => 'read', 'title' => 'Start the timer', 'does' => 'Opens Focus and starts a pomodoro; "istirahat" or "rehat" starts a short break, "istirahat panjang" a long one.', 'examples' => ['gas fokus dulu', 'mau rehat bentar'], 'llm' => 'Never: covered.'],
    'create_task' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Add a task', 'does' => 'Puts it in the active board\'s first open column. Reads hari ini, besok, lusa, a weekday, "tgl 5", an ISO date, and "jam 15.30" with a date.', 'examples' => ['ingetin bayar wifi besok', 'tolong ingetin gue beli galon besok jam 15.30'], 'llm' => 'A time without a date, a time range, an unreadable date phrase (minggu depan), no title, or no board.'],
    'complete_task' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Finish a task', 'does' => 'Completes the one open task whose title is in the message.', 'examples' => ['bayar wifi udah selesai'], 'llm' => 'No match, or more than one.'],
    'create_note' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Save a note', 'does' => 'Saves what follows the command words ("catatin ke notes:") as a sticky note.', 'examples' => ['catatin ke notes: ide bikin aplikasi resep'], 'llm' => 'Nothing left after the command words.'],
    'create_goal' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Add a goal', 'does' => 'Creates a goal with only a title.', 'examples' => ['bikin goal belajar gitar'], 'llm' => 'The message mentions a deadline or a period; a SMART goal needs the details.'],
    'mark_habit' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Tick a habit', 'does' => 'Marks today done for the one habit whose name is in the message.', 'examples' => ['udah reading hari ini'], 'llm' => 'An unknown habit, two habits, or an undo (belum, batal).'],
    'undo_habit' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Undo a habit tick', 'does' => 'Unchecks one named habit for today when explicitly asked.', 'examples' => ['batalin centang habit reading hari ini'], 'llm' => 'Another date, an ambiguous habit, extra instructions, or approval required.'],
    'create_schedule' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Add a schedule', 'does' => 'Writes a timed event to the Notion task database. Needs a date and both times.', 'examples' => ['meeting tim jam 10 sampai 11 besok', 'kuliah jam 13.00-15.00 senin'], 'llm' => 'One time only, an hour before 07:00 without "pagi", no date, or no title.'],
    'reconcile_balance' => ['group' => 'Money moves', 'kind' => 'money', 'title' => 'Correct a balance', 'does' => 'Makes a wallet match its real balance with one Penyesuaian row. Short numbers are thousands. Changes nothing when it already matches.', 'examples' => ['benerin saldo cash 275', 'saldo bca aslinya 250rb'], 'llm' => 'No wallet, two wallets, or no number.'],
    'manage_debt' => ['group' => 'Money moves', 'kind' => 'money', 'title' => 'Debts and payments', 'does' => 'Records someone owing you, something you lent or borrowed, or a payment, through the debts tool. A wallet is always named; every word of the message has to be explained or it goes to the model.', 'examples' => ['andi utang gw 50rb jago', 'gw talangin budi 30rb cash', 'gw minjem ke dian 200rb bca', 'najwa bayar 50rb jago', 'gw bayar utang ke budi 100rb dana'], 'llm' => 'No wallet or no amount for a new debt, goods you bought on credit, a person named on both sides, a number to attach, a reminder, or anything left over that no rule explains.'],
    'manage_recurring' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Subscriptions and bills', 'does' => 'Adds a monthly bill (name, amount, wallet and a day), or pauses and resumes one that is already listed.', 'examples' => ['netflix 54rb dana tiap tanggal 5', 'stop netflix', 'lanjutin netflix'], 'llm' => 'A missing amount, wallet or day, a bill that is not on the list, or a name that is more than four words.'],
    'track_package' => ['group' => 'Create', 'kind' => 'write', 'title' => 'Track a package', 'does' => 'Adds a waybill with its courier and item, or stops tracking one by its resi. A check or a list is answered like Package status.', 'examples' => ['track paket JX1234567890 jnt sepatu', 'hapus resi JX1234567890'], 'llm' => 'No courier named (it is never guessed from the number), no resi, or a package that belongs to someone who should be told.'],
    'transfer_money' => ['group' => 'Money moves', 'kind' => 'money', 'title' => 'Move money between wallets', 'does' => 'Writes the out row, the in row and an optional admin fee row. The first wallet sends unless the text says "ke X dari Y".', 'examples' => ['transfer jago ke dana 100rb admin 2500'], 'llm' => 'Not exactly two wallets, or no amount.'],
];

/** Fixed rules: they need neither Jev nor a model, and work without a Typesafe key. */
const JEV_RULES = [
    ['title' => 'Parking', 'does' => 'Logs Rp2.000 from Cash under Transport.', 'examples' => ['parkir', 'parkir motor', 'parkir mobil']],
    ['title' => 'Balance', 'does' => 'Answers with the wallet balances; a correction such as "benerin saldo" is not a balance question.', 'examples' => ['saldo', 'cek saldo jago']],
    ['title' => 'Pomodoro', 'does' => 'Opens Focus and starts the timer.', 'examples' => ['mulai pomodoro', 'pomodoro', 'mulai fokus', 'istirahat pendek', 'istirahat panjang']],
];

/** What always needs the language model, so the page can say it plainly. */
const JEV_LLM_ONLY = [
    'Deleting or changing an existing entry ("salah, batalin", "ganti ke 35rb"): it needs your approval and the right row',
    'Debts that are goods on credit, a person named on both sides, a reminder to collect, or a number to attach',
    'A package for someone else who should be told, or one with no courier named',
    'Sending a WhatsApp message',
    'Anything that reads or writes Notion pages directly',
    'Judgements and comparisons about spending ("paling boros", "dibanding bulan lalu")',
    'Chat, questions about how things work, and anything Jev is not sure about, or that has words no rule explains',
];

/** @return array<string,mixed> the page's data, with the thresholds the code really uses. */
function jev_catalog_view(array $config): array
{
    $groups = [];
    foreach (JEV_CATALOG as $intent => $entry) $groups[$entry['group']][] = ['intent' => $intent] + $entry;
    $list = [];
    foreach ($groups as $name => $entries) $list[] = ['name' => $name, 'entries' => $entries];
    return [
        'ready' => (string) ($config['typesafe_key'] ?? '') !== '',
        'thresholds' => ['intent' => PREFLIGHT_MIN_INTENT_CONFIDENCE, 'transaction' => PREFLIGHT_MIN_TRANSACTION, 'risk' => PREFLIGHT_MAX_RISK, 'money_risk' => JEV_MONEY_MAX_RISK],
        'groups' => $list,
        'rules' => JEV_RULES,
        'llm_only' => JEV_LLM_ONLY,
        'count' => count(JEV_CATALOG),
    ];
}
