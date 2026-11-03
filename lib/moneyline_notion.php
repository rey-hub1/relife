<?php

declare(strict_types=1);

require_once __DIR__ . '/notion_app.php';
require_once __DIR__ . '/api_response.php';

/**
 * Finance's view of the user's Notion "MoneyLine" ledger.
 *
 * MoneyLine is a wallet ledger, not a budget: one row per movement with Name (title),
 * Amount (number, SIGNED: money out is negative), Type (Pengeluaran / Pemasukan),
 * Category (select), wallet (select) and Date. A wallet's balance is therefore the sum of
 * Amount over its rows.
 *
 * Rows whose category is Penyesuaian (balance corrections) or Transfer (money moving
 * between the user's own wallets) change a wallet balance but are not real income or
 * spending, so the month totals leave them out.
 */

const MONEYLINE_PAGE_SIZE = 100;
const MONEYLINE_MAX_PAGES = 30;
const MONEYLINE_NEUTRAL = ['Penyesuaian', 'Transfer'];
const MONEYLINE_TYPES = ['Pengeluaran', 'Pemasukan'];

function moneyline_source(PDO $db): array
{
    $client = notion_app_client($db);
    return ['client' => $client, 'dataSourceId' => notion_app_data_source_id($client, 'moneyline')];
}

function moneyline_guard(callable $action): mixed
{
    try {
        return $action();
    } catch (NotionException $error) {
        throw new ApiException(502, 'notion_failed', $error->getMessage());
    }
}

function moneyline_row(array $page): array
{
    $p = (array) ($page['properties'] ?? []);
    $text = '';
    foreach ((array) ($p['Name']['title'] ?? []) as $span) if (is_array($span)) $text .= (string) ($span['plain_text'] ?? '');
    $date = $p['Date']['date']['start'] ?? null;
    return [
        'id' => (string) ($page['id'] ?? ''),
        'name' => trim($text),
        'amount' => is_numeric($p['Amount']['number'] ?? null) ? (float) $p['Amount']['number'] : 0.0,
        'type' => $p['Type']['select']['name'] ?? null,
        'category' => $p['Category']['select']['name'] ?? null,
        'wallet' => $p['wallet']['select']['name'] ?? null,
        'date' => is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}/', $date, $m) === 1 ? $m[0] : null,
        'url' => (string) ($page['url'] ?? ''),
    ];
}

/** Every row, following Notion's cursor. Capped so a runaway database cannot stall a request. */
function moneyline_all(NotionClient $client, string $dataSourceId): array
{
    $rows = [];
    $cursor = null;
    for ($page = 0; $page < MONEYLINE_MAX_PAGES; $page++) {
        $payload = ['page_size' => MONEYLINE_PAGE_SIZE, 'sorts' => [['property' => 'Date', 'direction' => 'descending']]];
        if ($cursor !== null) $payload['start_cursor'] = $cursor;
        $response = moneyline_guard(fn () => $client->call('POST', '/data_sources/' . rawurlencode($dataSourceId) . '/query', $payload));
        foreach (($response['results'] ?? []) as $item) if (is_array($item)) $rows[] = moneyline_row($item);
        $cursor = $response['next_cursor'] ?? null;
        if (empty($response['has_more']) || !is_string($cursor)) break;
    }
    return $rows;
}

function moneyline_month(mixed $value): string
{
    if ($value === null || $value === '') return api_today() === '' ? '' : substr(api_today(), 0, 7);
    if (!is_string($value) || preg_match('/^\d{4}-(0[1-9]|1[0-2])$/D', $value) !== 1) {
        throw new ApiException(422, 'validation_error', 'month must look like 2026-10.');
    }
    return $value;
}

/** @return array<string,mixed> */
function moneyline_summary(NotionClient $client, string $dataSourceId, mixed $month): array
{
    $month = moneyline_month($month);
    $rows = moneyline_all($client, $dataSourceId);

    $wallets = [];
    $income = 0.0;
    $weekIncome = 0.0;
    $weekStart = (new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta')))->modify('monday this week')->format('Y-m-d');
    $weekEnd = (new DateTimeImmutable($weekStart))->modify('+6 days')->format('Y-m-d');
    $expense = 0.0;
    $byCategory = [];
    $entries = [];
    foreach ($rows as $row) {
        $wallet = $row['wallet'] ?? null;
        if ($wallet !== null) $wallets[$wallet] = ($wallets[$wallet] ?? 0.0) + $row['amount'];
        if ($row['date'] !== null && $row['date'] >= $weekStart && $row['date'] <= $weekEnd && !in_array($row['category'], MONEYLINE_NEUTRAL, true) && $row['amount'] >= 0) $weekIncome += $row['amount'];
        if ($row['date'] === null || substr($row['date'], 0, 7) !== $month) continue;
        $entries[] = $row;
        if (in_array($row['category'], MONEYLINE_NEUTRAL, true)) continue;
        if ($row['amount'] >= 0) $income += $row['amount'];
        else {
            $expense += -$row['amount'];
            $key = $row['category'] ?? 'Lainnya';
            $byCategory[$key] = ($byCategory[$key] ?? 0.0) + -$row['amount'];
        }
    }
    arsort($byCategory);
    $walletList = [];
    foreach ($wallets as $name => $balance) $walletList[] = ['name' => $name, 'balance' => $balance];
    usort($walletList, fn ($a, $b) => $b['balance'] <=> $a['balance']);
    $categories = [];
    foreach ($byCategory as $name => $total) $categories[] = ['name' => $name, 'total' => $total];

    return [
        'dataSourceId' => $dataSourceId,
        'month' => $month,
        'wallets' => $walletList,
        'total' => array_sum($wallets),
        'income' => $income,
        'weekIncome' => $weekIncome,
        'weekStart' => $weekStart,
        'weekEnd' => $weekEnd,
        'expense' => $expense,
        'categories' => $categories,
        'entries' => array_slice($entries, 0, 200),
        'options' => moneyline_options($client, $dataSourceId),
    ];
}

/** Select options Notion already knows, so the form offers real values. */
function moneyline_options(NotionClient $client, string $dataSourceId): array
{
    $source = moneyline_guard(fn () => $client->call('GET', '/data_sources/' . rawurlencode($dataSourceId)));
    $names = static function (string $property) use ($source): array {
        $out = [];
        foreach ((array) ($source['properties'][$property]['select']['options'] ?? []) as $option) {
            if (is_array($option) && is_string($option['name'] ?? null) && $option['name'] !== '') $out[] = $option['name'];
        }
        return $out;
    };
    return ['category' => $names('Category'), 'wallet' => $names('wallet')];
}

function moneyline_id(mixed $value): string
{
    $id = is_string($value) ? trim($value) : '';
    if (!preg_match('/^[0-9a-fA-F-]{32,36}$/D', $id)) throw new ApiException(422, 'validation_error', 'A valid Notion entry id is required.');
    return $id;
}

/**
 * The form sends a positive amount and a type; Notion stores money out as negative.
 *
 * @return array<string,mixed> the created row
 */
function moneyline_create(NotionClient $client, string $dataSourceId, array $body): array
{
    $name = api_text($body['name'] ?? '', 'name', 300, true);
    $type = api_enum($body['type'] ?? null, 'type', MONEYLINE_TYPES);
    $amount = api_number($body['amount'] ?? null, 'amount');
    if ($amount <= 0) throw new ApiException(422, 'validation_error', 'amount must be positive.');
    $date = api_date($body['date'] ?? api_today(), 'date') ?? api_today();
    $properties = [
        'Name' => ['title' => notion_app_rich_text($name)],
        'Amount' => ['number' => $type === 'Pengeluaran' ? -$amount : $amount],
        'Type' => ['select' => ['name' => $type]],
        'Date' => ['date' => ['start' => $date]],
    ];
    foreach (['category' => 'Category', 'wallet' => 'wallet'] as $field => $property) {
        $value = $body[$field] ?? '';
        if (is_string($value) && trim($value) !== '') $properties[$property] = ['select' => ['name' => api_text($value, $field, 100, true)]];
    }
    $page = moneyline_guard(fn () => $client->createPage($dataSourceId, $properties, true));
    return moneyline_row($page);
}

/** Notion cannot destroy a row: this sends the page to the trash, where it can be restored. */
function moneyline_delete(NotionClient $client, array $body): array
{
    $id = moneyline_id($body['id'] ?? null);
    $page = moneyline_guard(fn () => $client->call('PATCH', '/pages/' . rawurlencode($id), ['in_trash' => true]));
    return ['id' => $id, 'trashed' => true, 'url' => (string) ($page['url'] ?? '')];
}
