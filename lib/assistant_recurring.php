<?php

declare(strict_types=1);

require_once __DIR__ . '/assistant_ledger.php';
require_once __DIR__ . '/assistant_debts.php';

/**
 * Recurring bills (Netflix, rent, electricity): the web counterpart of "Tool: Manage
 * Recurring". The assistant only keeps the list. Writing each month's ledger row is the job
 * of tools/charge-recurring.php, run from cron, because nothing in LifeOS runs on its own.
 *
 * Amount 0 means the amount changes every month: it is listed and reported as due, but
 * never charged automatically.
 */
const RECURRING_ACTIONS = ['add', 'list', 'stop', 'resume'];
const RECURRING_CATEGORIES = ['makan' => 'Makan', 'makanan' => 'Makan', 'jajan' => 'Makan', 'kopi' => 'Makan', 'transport' => 'Transport', 'transportasi' => 'Transport', 'bensin' => 'Transport', 'belanja' => 'Belanja', 'tagihan' => 'Tagihan', 'lainnya' => 'Lainnya'];

function assistant_recurring(array $input, PDO $db, array $config): mixed
{
    $action = assistant_pick($input, 'action', RECURRING_ACTIONS);
    if ($action === 'list') return recurring_list($db);
    $name = assistant_required($input, 'name');
    return match ($action) {
        'add' => recurring_add($db, $config, $name, $input),
        'stop' => recurring_set_active($db, $name, false),
        'resume' => recurring_set_active($db, $name, true),
    };
}

function recurring_key(string $name): string
{
    return mb_strtolower(trim(preg_replace('/\s+/u', ' ', $name) ?? $name));
}

function recurring_add(PDO $db, array $config, string $name, array $input): array
{
    $key = recurring_key($name);
    $day = isset($input['day_of_month']) && is_numeric($input['day_of_month']) ? (int) round((float) $input['day_of_month']) : 0;
    if ($day < 1 || $day > 31) throw new ApiException(422, 'validation_error', 'day_of_month must be 1 to 31: on which day of the month is it charged?');
    $variable = isset($input['amount']) && is_numeric($input['amount']) && (float) $input['amount'] == 0.0;
    $amount = $variable ? 0 : (int) round(ledger_amount($input['amount'] ?? null, 'amount', debts_scales_amounts($config)));
    $category = RECURRING_CATEGORIES[mb_strtolower(trim((string) ($input['category'] ?? '')))] ?? 'Tagihan';

    $client = assistant_notion_client($config);
    $wallet = ledger_wallet($client, notion_app_data_source_id($client, 'moneyline'), $input['wallet'] ?? null);

    $exists = $db->prepare('SELECT COUNT(*) FROM assistant_recurring WHERE user_id = ? AND name_key = ?');
    $exists->execute([life_os_user_id(), $key]);
    if ((int) $exists->fetchColumn() > 0) {
        return ['saved' => false, 'duplicate' => true, 'message' => $name . ' is already on the list, so it was not added twice. To change the amount or the day, stop the old one and add it again.'];
    }
    $insert = $db->prepare('INSERT INTO assistant_recurring (user_id, name, name_key, amount, wallet, category, day_of_month, active, last_charged, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)');
    $insert->execute([life_os_user_id(), $name, $key, $amount, $wallet, $category, $day, '', api_now()]);
    return [
        'saved' => true, 'name' => $name, 'amount' => $amount, 'wallet' => $wallet, 'category' => $category, 'day_of_month' => $day,
        'charged' => $variable ? 'never automatically (amount changes)' : 'on day ' . $day . ' of each month by the scheduled job tools/charge-recurring.php',
        'note' => $variable ? 'The amount is not fixed, so it is only listed and reported as due; log the real amount with moneyline add.' : 'Nothing is charged by this chat. If the scheduled job is not installed, this bill is only a list entry.',
    ];
}

function recurring_list(PDO $db): array
{
    $query = $db->prepare('SELECT * FROM assistant_recurring WHERE user_id = ? ORDER BY day_of_month, name');
    $query->execute([life_os_user_id()]);
    $active = $paused = [];
    foreach ($query->fetchAll() as $row) {
        $item = ['name' => (string) $row['name'], 'amount' => (int) $row['amount'], 'wallet' => (string) $row['wallet'], 'category' => (string) $row['category'], 'day_of_month' => (int) $row['day_of_month'], 'last_charged' => (string) $row['last_charged']];
        if ((int) $row['active'] === 1) $active[] = $item; else $paused[] = $item;
    }
    return ['active' => $active, 'paused' => $paused, 'monthly_total' => array_sum(array_column($active, 'amount'))];
}

function recurring_set_active(PDO $db, string $name, bool $active): array
{
    $update = $db->prepare('UPDATE assistant_recurring SET active = ? WHERE user_id = ? AND name_key = ?');
    $update->execute([$active ? 1 : 0, life_os_user_id(), recurring_key($name)]);
    if ($update->rowCount() === 0) {
        // MySQL reports 0 changed rows when the value already matches; tell that apart from "no such bill".
        $exists = $db->prepare('SELECT COUNT(*) FROM assistant_recurring WHERE user_id = ? AND name_key = ?');
        $exists->execute([life_os_user_id(), recurring_key($name)]);
        if ((int) $exists->fetchColumn() === 0) return ['saved' => false, 'message' => 'No recurring bill is named "' . $name . '". List them first.'];
    }
    return ['saved' => true, 'name' => $name, 'active' => $active];
}

/** Removes a bill from the list (the Finance page). Entries already written to the ledger stay. */
function recurring_delete(PDO $db, string $name): array
{
    $delete = $db->prepare('DELETE FROM assistant_recurring WHERE user_id = ? AND name_key = ?');
    $delete->execute([life_os_user_id(), recurring_key($name)]);
    if ($delete->rowCount() === 0) return ['deleted' => false, 'message' => 'No recurring bill is named "' . $name . '".'];
    return ['deleted' => true, 'name' => $name];
}

/**
 * The due date this month if the bill should be charged now, else null.
 *
 * Due once the day has come (clamped to the month's last day, so day 31 is charged on the
 * 28th, 29th or 30th in a short month) and not yet charged for this month. A job that
 * missed a few days still charges this month once; a month it missed entirely is not
 * back-filled.
 *
 * @param array<string,mixed> $row
 */
function recurring_due_date(array $row, DateTimeImmutable $today): ?string
{
    if ((int) $row['active'] !== 1 || (int) $row['amount'] <= 0) return null;
    $month = $today->format('Y-m');
    if ((string) $row['last_charged'] === $month) return null;
    $day = min((int) $row['day_of_month'], (int) $today->format('t'));
    if ((int) $today->format('j') < $day) return null;
    return sprintf('%s-%02d', $month, $day);
}

/**
 * Charges what is due for the current user. Safe to run as often as you like: a bill is
 * claimed in the database first (a single conditional UPDATE), so two overlapping runs, or a
 * second run the same day, cannot both write the month's row. If the ledger write then
 * fails the claim is released so the next run retries.
 *
 * @return array{charged:list<string>, reminders:list<string>, failed:list<string>}
 */
function recurring_charge_due(PDO $db, array $config, DateTimeImmutable $today): array
{
    $query = $db->prepare('SELECT * FROM assistant_recurring WHERE user_id = ? AND active = 1 ORDER BY day_of_month, id');
    $query->execute([life_os_user_id()]);
    $month = $today->format('Y-m');
    $report = ['charged' => [], 'reminders' => [], 'failed' => []];
    $client = null;
    $source = '';
    foreach ($query->fetchAll() as $row) {
        $name = (string) $row['name'];
        if ((int) $row['amount'] <= 0) {
            // Variable amount: nothing to write. Reported on the due day only.
            if ((int) $today->format('j') === min((int) $row['day_of_month'], (int) $today->format('t'))) $report['reminders'][] = $name;
            continue;
        }
        $due = recurring_due_date($row, $today);
        if ($due === null) continue;
        $claim = $db->prepare("UPDATE assistant_recurring SET last_charged = ? WHERE id = ? AND user_id = ? AND last_charged <> ?");
        $claim->execute([$month, (int) $row['id'], life_os_user_id(), $month]);
        if ($claim->rowCount() !== 1) continue;
        try {
            $client ??= assistant_notion_client($config);
            $source = $source !== '' ? $source : notion_app_data_source_id($client, 'moneyline');
            moneyline_create($client, $source, ['name' => $name, 'amount' => (int) $row['amount'], 'type' => 'Pengeluaran', 'category' => (string) $row['category'], 'wallet' => (string) $row['wallet'], 'date' => $due]);
            $report['charged'][] = $name . ' Rp' . number_format((int) $row['amount'], 0, ',', '.') . ' (' . $row['wallet'] . ', ' . $due . ')';
        } catch (Throwable $error) {
            $release = $db->prepare('UPDATE assistant_recurring SET last_charged = ? WHERE id = ? AND user_id = ?');
            $release->execute([(string) $row['last_charged'], (int) $row['id'], life_os_user_id()]);
            $report['failed'][] = $name . ': ' . $error->getMessage();
        }
    }
    return $report;
}
