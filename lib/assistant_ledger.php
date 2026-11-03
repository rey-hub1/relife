<?php

declare(strict_types=1);

require_once __DIR__ . '/moneyline_notion.php';

/**
 * The assistant's view of the MoneyLine ledger in Notion: the same actions the WhatsApp
 * n8n bot has as separate tool workflows (create expense, check balance, query spending,
 * transfer between wallets, reconcile a balance, edit or cancel a row), as one tool.
 *
 * Conventions are the ledger's own, shared with Finance (lib/moneyline_notion.php):
 * amounts are signed rupiah (money out is negative), Type repeats the direction, and a
 * wallet's balance is the sum of Amount over its rows. Rows in the Transfer and
 * Penyesuaian categories move balances but are not real income or spending, so spending
 * questions leave them out. The sign and the Type are decided here, never by the model,
 * so a row cannot disagree with itself.
 */
const LEDGER_ACTIONS = ['add', 'recent', 'balances', 'query', 'transfer', 'reconcile', 'update', 'cancel'];
const LEDGER_WALLET_ALIASES = ['bca' => 'BCA', 'seabank' => 'SeaBank', 'sea bank' => 'SeaBank', 'sea' => 'SeaBank', 'ovo' => 'OVO', 'dana' => 'Dana', 'cash' => 'Cash', 'tunai' => 'Cash', 'jago' => 'Jago', 'bank jago' => 'Jago'];
const LEDGER_PERIODS = ['today', 'yesterday', 'week', 'last_week', 'month', 'last_month', 'year', 'all'];

function assistant_moneyline(array $input, array $config): mixed
{
    $client = assistant_notion_client($config);
    $source = notion_app_data_source_id($client, 'moneyline');
    $action = assistant_pick($input, 'action', LEDGER_ACTIONS);

    return match ($action) {
        'add' => ledger_add($client, $source, $input),
        'recent' => ledger_recent($client, $source, $input),
        'balances' => ledger_balances($client, $source),
        'query' => ledger_query($client, $source, $input),
        'transfer' => ledger_transfer($client, $source, $input),
        'reconcile' => ledger_reconcile($client, $source, $input),
        'update' => ledger_update($client, $input),
        'cancel' => moneyline_delete($client, ['id' => $input['id'] ?? null]),
    };
}

/** Full rupiah, or a short number meaning thousands (the ledger is never under Rp1.000 for a balance or a price). */
function ledger_amount(mixed $value, string $field = 'amount', bool $thousands = false): float
{
    if (!is_int($value) && !is_float($value) && !(is_string($value) && is_numeric($value))) throw new ApiException(422, 'validation_error', $field . ' is required.');
    $amount = abs((float) $value);
    if ($thousands && $amount > 0 && $amount < 1000) $amount *= 1000;
    // 20 means twenty thousand in shorthand; catching it here keeps a model slip from
    // logging Rp20 against a Rp20.000 coffee.
    if ($amount < 100) throw new ApiException(422, 'validation_error', $field . ' must be in full rupiah: 20 thousand is 20000, not 20.');
    if ($amount > 1000000000000) throw new ApiException(422, 'validation_error', 'That amount is too large.');
    return $amount;
}

/** A wallet the ledger knows, from an alias or any casing; anything else is refused with the valid list. */
function ledger_wallet(NotionClient $client, string $source, mixed $value, string $field = 'wallet'): string
{
    $raw = is_string($value) ? trim($value) : '';
    if ($raw === '') throw new ApiException(422, 'validation_error', $field . ' is required.');
    $known = moneyline_options($client, $source)['wallet'];
    $key = mb_strtolower($raw);
    $name = LEDGER_WALLET_ALIASES[$key] ?? $raw;
    foreach ($known as $option) if (mb_strtolower($option) === mb_strtolower($name)) return $option;
    throw new ApiException(422, 'validation_error', $field . ' must be one of: ' . implode(', ', $known) . '. Ask the user which wallet they mean.');
}

function ledger_add(NotionClient $client, string $source, array $input): array
{
    $amount = ledger_amount($input['amount'] ?? null);
    $type = isset($input['type']) && is_string($input['type']) && $input['type'] !== '' ? $input['type'] : 'Pengeluaran';
    $type = assistant_pick(['type' => $type], 'type', MONEYLINE_TYPES);
    $category = isset($input['category']) && is_string($input['category']) ? trim($input['category']) : '';
    if (in_array($category, MONEYLINE_NEUTRAL, true)) throw new ApiException(422, 'validation_error', 'Transfer and Penyesuaian are reserved for the transfer and reconcile actions.');
    if ($category === '' && $type === 'Pengeluaran') $category = 'Lainnya';
    $name = assistant_required($input, 'name');
    $row = moneyline_create($client, $source, [
        'name' => mb_strtoupper(mb_substr($name, 0, 1)) . mb_substr($name, 1),
        'amount' => $amount, 'type' => $type, 'category' => $category,
        'wallet' => isset($input['wallet']) && is_string($input['wallet']) && trim($input['wallet']) !== '' ? ledger_wallet($client, $source, $input['wallet']) : '',
        'date' => isset($input['date']) && is_string($input['date']) && $input['date'] !== '' ? $input['date'] : api_today(),
    ]);
    return ['saved' => true] + $row;
}

function ledger_recent(NotionClient $client, string $source, array $input): array
{
    $limit = isset($input['limit']) ? max(1, min(30, (int) $input['limit'])) : 10;
    $query = isset($input['query']) && is_string($input['query']) ? mb_strtolower(trim($input['query'])) : '';
    $data = $client->queryDataSource($source, [], [['property' => 'Date', 'direction' => 'descending']], $query === '' ? $limit : 100);
    $rows = array_map('moneyline_row', array_values(array_filter($data['results'] ?? [], 'is_array')));
    if ($query !== '') $rows = array_values(array_filter($rows, fn ($row) => str_contains(mb_strtolower($row['name']), $query)));
    return array_map(fn ($row) => array_intersect_key($row, array_flip(['id', 'name', 'amount', 'type', 'category', 'wallet', 'date'])), array_slice($rows, 0, $limit));
}

function ledger_balances(NotionClient $client, string $source): array
{
    $totals = [];
    foreach (moneyline_all($client, $source) as $row) {
        $wallet = $row['wallet'] ?? '(no wallet)';
        $totals[$wallet] = ($totals[$wallet] ?? 0.0) + $row['amount'];
    }
    ksort($totals);
    return ['wallets' => $totals, 'total' => array_sum($totals)];
}

/** @return array{0:?string,1:?string} inclusive date bounds in the instance timezone; nulls mean unbounded */
function ledger_period(string $period): array
{
    $today = new DateTimeImmutable('today', new DateTimeZone(life_os_timezone()));
    $fmt = fn (DateTimeImmutable $date) => $date->format('Y-m-d');
    if (preg_match('/^\d{4}-(0[1-9]|1[0-2])$/D', $period) === 1) {
        $first = new DateTimeImmutable($period . '-01', $today->getTimezone());
        return [$fmt($first), $fmt($first->modify('last day of this month'))];
    }
    return match ($period) {
        'today' => [$fmt($today), $fmt($today)],
        'yesterday' => [$fmt($today->modify('-1 day')), $fmt($today->modify('-1 day'))],
        'week' => [$fmt($today->modify('monday this week')), $fmt($today)],
        'last_week' => [$fmt($today->modify('monday last week')), $fmt($today->modify('sunday last week'))],
        'month' => [$fmt($today->modify('first day of this month')), $fmt($today)],
        'last_month' => [$fmt($today->modify('first day of last month')), $fmt($today->modify('last day of last month'))],
        'year' => [$today->format('Y') . '-01-01', $fmt($today)],
        'all' => [null, null],
        default => throw new ApiException(422, 'validation_error', 'period must be one of: ' . implode(', ', LEDGER_PERIODS) . ', or YYYY-MM.'),
    };
}

/** Totals, categories, wallets and the biggest items for a period; transfers and balance corrections are left out. */
function ledger_query(NotionClient $client, string $source, array $input): array
{
    $period = isset($input['period']) && is_string($input['period']) && $input['period'] !== '' ? $input['period'] : 'month';
    [$from, $to] = ledger_period($period);
    $category = isset($input['category']) && is_string($input['category']) ? mb_strtolower(trim($input['category'])) : '';
    $wallet = isset($input['wallet']) && is_string($input['wallet']) && trim($input['wallet']) !== '' ? ledger_wallet($client, $source, $input['wallet']) : '';
    $expense = 0.0;
    $income = 0.0;
    $byCategory = [];
    $byWallet = [];
    $items = [];
    foreach (moneyline_all($client, $source) as $row) {
        if ($row['date'] === null || ($from !== null && $row['date'] < $from) || ($to !== null && $row['date'] > $to)) continue;
        if (in_array($row['category'], MONEYLINE_NEUTRAL, true)) continue;
        if ($wallet !== '' && $row['wallet'] !== $wallet) continue;
        if ($category !== '' && mb_strtolower((string) $row['category']) !== $category) continue;
        if ($row['amount'] >= 0) { $income += $row['amount']; continue; }
        $spent = -$row['amount'];
        $expense += $spent;
        $byCategory[$row['category'] ?? 'Lainnya'] = ($byCategory[$row['category'] ?? 'Lainnya'] ?? 0.0) + $spent;
        $byWallet[$row['wallet'] ?? '(no wallet)'] = ($byWallet[$row['wallet'] ?? '(no wallet)'] ?? 0.0) + $spent;
        $items[] = ['name' => $row['name'], 'amount' => $spent, 'date' => $row['date'], 'category' => $row['category'], 'wallet' => $row['wallet']];
    }
    arsort($byCategory);
    arsort($byWallet);
    usort($items, fn ($a, $b) => $b['amount'] <=> $a['amount']);
    return [
        'period' => $period, 'from' => $from, 'to' => $to,
        'expense_total' => $expense, 'income_total' => $income, 'net' => $income - $expense,
        'expense_count' => count($items),
        'expense_by_category' => $byCategory, 'expense_by_wallet' => $byWallet,
        'largest_expenses' => array_slice($items, 0, 5),
    ];
}

/** Money between the user's own wallets: an out row, an in row, and an optional admin fee. */
function ledger_transfer(NotionClient $client, string $source, array $input): array
{
    $from = ledger_wallet($client, $source, $input['from_wallet'] ?? null, 'from_wallet');
    $to = ledger_wallet($client, $source, $input['to_wallet'] ?? null, 'to_wallet');
    if ($from === $to) throw new ApiException(422, 'validation_error', 'from_wallet and to_wallet must differ.');
    $amount = ledger_amount($input['amount'] ?? null);
    $fee = isset($input['admin_fee']) && is_numeric($input['admin_fee']) && (float) $input['admin_fee'] > 0 ? ledger_amount($input['admin_fee'], 'admin_fee') : 0.0;
    $date = api_today();
    $rows = [
        moneyline_create($client, $source, ['name' => 'Transfer ke ' . $to, 'amount' => $amount, 'type' => 'Pengeluaran', 'category' => 'Transfer', 'wallet' => $from, 'date' => $date]),
        moneyline_create($client, $source, ['name' => 'Transfer dari ' . $from, 'amount' => $amount, 'type' => 'Pemasukan', 'category' => 'Transfer', 'wallet' => $to, 'date' => $date]),
    ];
    if ($fee > 0) $rows[] = moneyline_create($client, $source, ['name' => 'Biaya admin transfer', 'amount' => $fee, 'type' => 'Pengeluaran', 'category' => 'Tagihan', 'wallet' => $from, 'date' => $date]);
    return ['saved' => true, 'from' => $from, 'to' => $to, 'amount' => $amount, 'admin_fee' => $fee, 'rows' => array_map(fn ($row) => $row['id'], $rows)];
}

/**
 * Makes a wallet's recorded balance match the real one by writing one Penyesuaian row for
 * the difference. real_amount is the real balance, not the difference; a short number
 * ("bca 30") means thousands.
 */
function ledger_reconcile(NotionClient $client, string $source, array $input): array
{
    $wallet = ledger_wallet($client, $source, $input['wallet'] ?? null);
    $real = ledger_amount($input['real_amount'] ?? null, 'real_amount', true);
    $recorded = 0.0;
    foreach (moneyline_all($client, $source) as $row) if ($row['wallet'] === $wallet) $recorded += $row['amount'];
    $diff = $real - $recorded;
    if (abs($diff) < 1) return ['saved' => false, 'wallet' => $wallet, 'recorded' => $recorded, 'real' => $real, 'message' => 'The recorded balance already matches.'];
    $row = moneyline_create($client, $source, [
        'name' => 'Penyesuaian saldo ' . $wallet, 'amount' => abs($diff), 'type' => $diff > 0 ? 'Pemasukan' : 'Pengeluaran',
        'category' => 'Penyesuaian', 'wallet' => $wallet, 'date' => api_today(),
    ]);
    return ['saved' => true, 'wallet' => $wallet, 'recorded' => $recorded, 'real' => $real, 'adjustment' => $diff, 'id' => $row['id']];
}

/** Changes the amount (its size; the original direction is kept) and/or the wallet of one row. */
function ledger_update(NotionClient $client, array $input): array
{
    $id = moneyline_id($input['id'] ?? null);
    $properties = [];
    if (array_key_exists('amount', $input) && $input['amount'] !== null && $input['amount'] !== '') {
        $page = moneyline_guard(fn () => $client->page($id));
        $current = moneyline_row($page);
        $properties['Amount'] = ['number' => ledger_amount($input['amount']) * ($current['amount'] < 0 ? -1 : 1)];
    }
    if (isset($input['wallet']) && is_string($input['wallet']) && trim($input['wallet']) !== '') {
        $properties['wallet'] = ['select' => ['name' => ledger_wallet($client, notion_app_data_source_id($client, 'moneyline'), $input['wallet'])]];
    }
    if ($properties === []) throw new ApiException(422, 'validation_error', 'Give a new amount or wallet to change.');
    return ['saved' => true] + moneyline_row(moneyline_guard(fn () => $client->updatePage($id, $properties)));
}
