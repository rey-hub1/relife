<?php

declare(strict_types=1);

require_once __DIR__ . '/assistant_ledger.php';
require_once __DIR__ . '/waha_client.php';

/**
 * Debts and credit with other people, the web counterpart of the WhatsApp bot's
 * "Tool: Manage Debt" workflow.
 *
 * The bot keeps these rows in an n8n Data Table that nothing outside n8n can read, so
 * LifeOS keeps its own (assistant_debts). The balance rules are the bot's:
 *
 *   owed_to_me   the user lent or covered: money LEFT a wallet, so a ledger row is written.
 *   i_owe        the user borrowed money: it ARRIVED in a wallet, so a ledger row is written.
 *   i_owe_goods  the user bought something and has not paid: no money moved, so no wallet is
 *                needed and the balance is not touched until a payment is made.
 *
 * `amount` is what is still open. A partial payment lowers it, and a payment is a ledger row
 * of its own. Wallet balances are only ever moved through MoneyLine rows (assistant_ledger),
 * so the debt table and the ledger cannot disagree about a sign.
 *
 * Reminders are two steps on purpose: `remind` only builds the draft, `send_reminder`
 * sends it, and the approval gate holds that second call in every mode.
 */
const DEBT_ACTIONS = ['add', 'list', 'paid', 'delete', 'set_phone', 'remind', 'send_reminder'];
const DEBT_DIRECTIONS = ['owed_to_me', 'i_owe', 'i_owe_goods'];

function assistant_debts(array $input, PDO $db, array $config): mixed
{
    $action = assistant_pick($input, 'action', DEBT_ACTIONS);
    if ($action === 'list') return debts_list($db, $input);
    $person = assistant_required($input, 'person');
    $key = debts_key($person);
    return match ($action) {
        'add' => debts_add($db, $config, $person, $key, $input),
        'paid' => debts_paid($db, $config, $person, $key, $input),
        'delete' => debts_delete($db, $config, $person, $key, $input),
        'set_phone' => debts_set_phone($db, $person, $key, $input),
        'remind' => debts_remind($db, $person, $key),
        'send_reminder' => debts_send_reminder($db, $config, $person, $key, $input),
    };
}

/**
 * In chat a bare 50 means fifty thousand, as in the bot. The Finance page has a field for
 * full rupiah, so it sets `exact_amounts` and a typed 500 stays 500 (and is then refused as
 * too small instead of silently becoming 500,000).
 */
function debts_scales_amounts(array $config): bool
{
    return empty($config['exact_amounts']);
}

function debts_key(string $person): string
{
    return mb_strtolower(trim(preg_replace('/\s+/u', ' ', $person) ?? $person));
}

function debts_direction(mixed $value, bool $required): string
{
    $direction = is_string($value) ? trim($value) : '';
    if ($direction === '') {
        if ($required) throw new ApiException(422, 'validation_error', 'direction must be one of: ' . implode(', ', DEBT_DIRECTIONS) . '.');
        return '';
    }
    if (!in_array($direction, DEBT_DIRECTIONS, true)) throw new ApiException(422, 'validation_error', 'direction must be one of: ' . implode(', ', DEBT_DIRECTIONS) . '.');
    return $direction;
}

/** @return list<array<string,mixed>> open (or all) rows for one person, oldest first */
function debts_rows(PDO $db, string $key, bool $openOnly = true): array
{
    $query = $db->prepare('SELECT * FROM assistant_debts WHERE user_id = ? AND person_key = ?' . ($openOnly ? " AND status = 'open'" : '') . ' ORDER BY created_at, id');
    $query->execute([life_os_user_id(), $key]);
    return $query->fetchAll();
}

function debts_public(array $row): array
{
    return [
        'id' => (int) $row['id'], 'person' => (string) $row['person'], 'direction' => (string) $row['direction'],
        'amount' => (int) $row['amount'], 'original_amount' => (int) $row['original_amount'],
        'note' => (string) $row['note'], 'due_date' => (string) $row['due_date'], 'status' => (string) $row['status'],
        'has_phone' => (string) $row['phone'] !== '',
    ];
}

/**
 * Narrows a person's rows to one side: what they owe the user, or what the user owes them
 * (borrowed money and unpaid purchases). A person who is on both sides must be asked about,
 * because settling the wrong side would write a ledger row with the wrong sign.
 *
 * @param list<array<string,mixed>> $rows
 * @return list<array<string,mixed>>
 */
function debts_one_side(array $rows, string $given, string $person): array
{
    $owed = fn (array $row) => $row['direction'] === 'owed_to_me';
    if ($given !== '') {
        $rows = array_values(array_filter($rows, fn ($row) => $given === 'owed_to_me' ? $owed($row) : !$owed($row)));
    } elseif (count(array_unique(array_map($owed, $rows))) > 1) {
        throw new ApiException(422, 'validation_error', $person . ' is on both sides: they owe the user and the user owes them. Ask the user which one, then pass direction.');
    }
    return $rows;
}

/** The ledger rows to write for a debt movement; kept in one place so add, paid and delete agree. */
function debts_ledger_entry(string $kind, string $direction, string $person): array
{
    $borrow = $direction === 'i_owe';
    return match ($kind) {
        'add' => ['name' => $borrow ? 'Pinjam dari ' . $person : 'Talangin ' . $person, 'type' => $borrow ? 'Pemasukan' : 'Pengeluaran'],
        'paid' => $direction === 'owed_to_me'
            ? ['name' => 'Pelunasan utang ' . $person, 'type' => 'Pemasukan']
            : ['name' => ($direction === 'i_owe_goods' ? 'Bayar utang barang ke ' : 'Bayar utang ke ') . $person, 'type' => 'Pengeluaran'],
        'undo' => ['name' => $borrow ? 'Batal pinjam dari ' . $person : 'Batal talangin ' . $person, 'type' => $borrow ? 'Pengeluaran' : 'Pemasukan'],
    };
}

/**
 * Runs the database change and the ledger writes as one unit. The ledger is external and can
 * fail, the database cannot be rolled back from Notion, so the database work is wrapped in a
 * transaction and any ledger row already written is sent to the trash if the unit fails.
 *
 * @param callable(array &$created): mixed $work pushes the id of every ledger row it writes onto $created
 */
function debts_atomic(PDO $db, NotionClient|null $client, callable $work): mixed
{
    $created = [];
    $db->beginTransaction();
    try {
        $result = $work($created);
        $db->commit();
        return $result;
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        foreach ($created as $id) {
            try { if ($client !== null) moneyline_delete($client, ['id' => $id]); } catch (Throwable) { /* nothing more can be done; the row is reported below */ }
        }
        throw $error;
    }
}

function debts_add(PDO $db, array $config, string $person, string $key, array $input): array
{
    $direction = debts_direction($input['direction'] ?? null, true);
    $amount = (int) round(ledger_amount($input['amount'] ?? null, 'amount', debts_scales_amounts($config)));
    $note = $direction === 'owed_to_me' ? '' : mb_substr(trim(preg_replace('/\s+/u', ' ', (string) ($input['note'] ?? '')) ?? ''), 0, 120);
    $due = isset($input['due_date']) && is_string($input['due_date']) && trim($input['due_date']) !== '' ? (api_date($input['due_date'], 'due_date') ?? '') : '';
    $phone = isset($input['phone']) && trim((string) $input['phone']) !== '' ? waha_phone($input['phone']) : '';
    if (isset($input['phone']) && trim((string) $input['phone']) !== '' && $phone === '') throw new ApiException(422, 'validation_error', 'That phone number does not look right. Copy it exactly as the user wrote it.');

    // The same debt twice within ten minutes is almost always a repeated message, and a
    // second ledger row would move the balance twice.
    $recent = $db->prepare("SELECT COUNT(*) FROM assistant_debts WHERE user_id = ? AND person_key = ? AND direction = ? AND original_amount = ? AND created_at > ?");
    $recent->execute([life_os_user_id(), $key, $direction, $amount, api_now() - 600000]);
    if ((int) $recent->fetchColumn() > 0) return ['saved' => false, 'duplicate' => true, 'message' => 'The same debt for ' . $person . ' was just recorded, so it was not recorded twice.'];

    $moves = $direction !== 'i_owe_goods';
    $wallet = '';
    $client = null;
    $source = '';
    if ($moves) {
        $client = assistant_notion_client($config);
        $source = notion_app_data_source_id($client, 'moneyline');
        if (!isset($input['wallet']) || !is_string($input['wallet']) || trim($input['wallet']) === '') {
            throw new ApiException(422, 'validation_error', 'wallet is required: ' . ($direction === 'i_owe' ? 'which wallet did the borrowed money arrive in?' : 'which wallet did the money come out of?'));
        }
        $wallet = ledger_wallet($client, $source, $input['wallet']);
    }

    $id = debts_atomic($db, $client, function (array &$created) use ($db, $client, $source, $person, $key, $direction, $amount, $note, $due, $phone, $wallet, $moves) {
        $now = api_now();
        $insert = $db->prepare('INSERT INTO assistant_debts (user_id, person, person_key, phone, direction, amount, original_amount, note, due_date, wallet, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $insert->execute([life_os_user_id(), $person, $key, $phone, $direction, $amount, $amount, $note, $due, $wallet, 'open', $now, $now]);
        $id = (int) $db->lastInsertId();
        if ($moves) {
            $entry = debts_ledger_entry('add', $direction, $person);
            $row = moneyline_create($client, $source, ['name' => $entry['name'], 'amount' => $amount, 'type' => $entry['type'], 'category' => 'Lainnya', 'wallet' => $wallet, 'date' => api_today()]);
            $created[] = $row['id'];
        }
        return $id;
    });

    // A phone given earlier for this person applies to the new debt too.
    if ($phone === '') {
        $known = $db->prepare("SELECT phone FROM assistant_debts WHERE user_id = ? AND person_key = ? AND phone <> '' ORDER BY id DESC LIMIT 1");
        $known->execute([life_os_user_id(), $key]);
        $earlier = (string) ($known->fetchColumn() ?: '');
        if ($earlier !== '') {
            $db->prepare('UPDATE assistant_debts SET phone = ? WHERE id = ? AND user_id = ?')->execute([$earlier, $id, life_os_user_id()]);
            $phone = $earlier;
        }
    }
    return [
        'saved' => true, 'id' => $id, 'person' => $person, 'direction' => $direction, 'amount' => $amount,
        'note' => $note, 'due_date' => $due, 'wallet' => $wallet, 'balance_moved' => $moves,
        'has_phone' => $phone !== '',
        'message' => $moves ? 'The balance of ' . $wallet . ' was updated.' : 'No money moved, so no balance was changed.',
    ];
}

function debts_list(PDO $db, array $input): array
{
    $scope = ($input['scope'] ?? 'open') === 'all' ? 'all' : 'open';
    $person = isset($input['person']) && is_string($input['person']) && trim($input['person']) !== '' ? debts_key($input['person']) : '';
    $sql = 'SELECT * FROM assistant_debts WHERE user_id = ?' . ($scope === 'open' ? " AND status = 'open'" : '') . ($person !== '' ? ' AND person_key = ?' : '') . ' ORDER BY created_at, id';
    $query = $db->prepare($sql);
    $query->execute(array_merge([life_os_user_id()], $person !== '' ? [$person] : []));
    $owed = $owe = [];
    foreach ($query->fetchAll() as $row) {
        if ($row['direction'] === 'owed_to_me') $owed[] = debts_public($row);
        else $owe[] = debts_public($row);
    }
    $open = fn (array $rows) => array_sum(array_map(fn ($row) => $row['status'] === 'open' ? $row['amount'] : 0, $rows));
    return [
        'owed_to_me' => $owed, 'i_owe' => $owe,
        'owed_to_me_total' => $open($owed), 'i_owe_total' => $open($owe),
        'note' => $owed === [] && $owe === [] ? 'No debts recorded.' : 'i_owe holds borrowed money and unpaid purchases; its note says what was bought.',
    ];
}

function debts_paid(PDO $db, array $config, string $person, string $key, array $input): array
{
    $rows = debts_one_side(debts_rows($db, $key), debts_direction($input['direction'] ?? null, false), $person);
    if ($rows === []) return ['saved' => false, 'message' => 'There is no open debt for ' . $person . '.'];
    $direction = (string) $rows[0]['direction'];
    $person = (string) $rows[0]['person'];
    $totalOpen = array_sum(array_map(fn ($row) => (int) $row['amount'], $rows));

    $client = assistant_notion_client($config);
    $source = notion_app_data_source_id($client, 'moneyline');
    if (!isset($input['wallet']) || !is_string($input['wallet']) || trim($input['wallet']) === '') {
        throw new ApiException(422, 'validation_error', 'wallet is required: ' . ($direction === 'owed_to_me' ? 'which wallet did the money arrive in?' : 'which wallet is the payment made from?'));
    }
    $wallet = ledger_wallet($client, $source, $input['wallet']);

    // No amount settles everything; an amount at or above what is open does too. The oldest
    // debt is paid first, the way the bot does it.
    $requested = isset($input['amount']) && is_numeric($input['amount']) && (float) $input['amount'] != 0.0 ? (int) round(ledger_amount($input['amount'], 'amount', debts_scales_amounts($config))) : 0;
    $paid = $requested <= 0 || $requested >= $totalOpen ? $totalOpen : $requested;
    $excess = $requested > $totalOpen ? $requested - $totalOpen : 0;

    debts_atomic($db, $client, function (array &$created) use ($db, $client, $source, $rows, $paid, $direction, $person, $wallet) {
        $left = $paid;
        $update = $db->prepare('UPDATE assistant_debts SET amount = ?, status = ?, updated_at = ? WHERE id = ? AND user_id = ?');
        foreach ($rows as $row) {
            if ($left <= 0) break;
            $applied = min($left, (int) $row['amount']);
            $remaining = (int) $row['amount'] - $applied;
            $left -= $applied;
            $update->execute([$remaining, $remaining <= 0 ? 'paid' : 'open', api_now(), (int) $row['id'], life_os_user_id()]);
        }
        $entry = debts_ledger_entry('paid', $direction, $person);
        $row = moneyline_create($client, $source, ['name' => $entry['name'], 'amount' => $paid, 'type' => $entry['type'], 'category' => 'Lainnya', 'wallet' => $wallet, 'date' => api_today()]);
        $created[] = $row['id'];
    });
    $remaining = $totalOpen - $paid;
    return [
        'saved' => true, 'person' => $person, 'direction' => $direction, 'paid' => $paid, 'remaining' => $remaining, 'settled' => $remaining <= 0,
        'wallet' => $wallet, 'money' => $direction === 'owed_to_me' ? 'in' : 'out',
        'excess' => $excess, 'message' => $excess > 0 ? 'More than the open amount was given; the extra ' . $excess . ' was not recorded anywhere.' : null,
    ];
}

function debts_delete(PDO $db, array $config, string $person, string $key, array $input): array
{
    $scope = ($input['scope'] ?? 'open') === 'all' ? 'all' : 'open';
    $rows = debts_one_side(debts_rows($db, $key, $scope === 'open'), debts_direction($input['direction'] ?? null, false), $person);
    if ($rows === []) return ['deleted' => 0, 'message' => 'There is nothing to delete for ' . $person . '.'];
    $person = (string) $rows[0]['person'];

    // Only a debt that is still open and once moved a balance has anything to give back. A
    // settled one already netted out, and an unpaid purchase never moved money.
    $reversals = [];
    foreach ($rows as $row) {
        if ($row['status'] === 'open' && $row['direction'] !== 'i_owe_goods' && (string) $row['wallet'] !== '' && (int) $row['amount'] > 0) {
            $reversals[] = ['direction' => (string) $row['direction'], 'wallet' => (string) $row['wallet'], 'amount' => (int) $row['amount']];
        }
    }
    $client = null;
    $source = '';
    if ($reversals !== []) {
        $client = assistant_notion_client($config);
        $source = notion_app_data_source_id($client, 'moneyline');
    }
    debts_atomic($db, $client, function (array &$created) use ($db, $client, $source, $rows, $reversals, $person) {
        $delete = $db->prepare('DELETE FROM assistant_debts WHERE id = ? AND user_id = ?');
        foreach ($rows as $row) $delete->execute([(int) $row['id'], life_os_user_id()]);
        foreach ($reversals as $reversal) {
            $entry = debts_ledger_entry('undo', $reversal['direction'], $person);
            $row = moneyline_create($client, $source, ['name' => $entry['name'], 'amount' => $reversal['amount'], 'type' => $entry['type'], 'category' => 'Lainnya', 'wallet' => $reversal['wallet'], 'date' => api_today()]);
            $created[] = $row['id'];
        }
    });
    $wallets = array_values(array_unique(array_column($reversals, 'wallet')));
    return [
        'deleted' => count($rows), 'person' => $person, 'scope' => $scope,
        'balance_restored' => array_sum(array_column($reversals, 'amount')), 'wallets' => $wallets,
        'message' => $reversals === [] ? 'No balance was touched: those records never moved money, or were already settled.' : 'The balance was put back.',
    ];
}

function debts_set_phone(PDO $db, string $person, string $key, array $input): array
{
    $phone = waha_phone($input['phone'] ?? '');
    if ($phone === '') throw new ApiException(422, 'validation_error', 'That phone number could not be read. Ask the user to type it or share the contact.');
    // Counted first: MySQL reports 0 rows for an UPDATE that changes nothing, such as the same number again.
    $open = count(debts_rows($db, $key));
    if ($open === 0) return ['saved' => false, 'message' => 'There is no open debt for ' . $person . ', so the number was not attached. Record the debt first.'];
    $update = $db->prepare("UPDATE assistant_debts SET phone = ?, updated_at = ? WHERE user_id = ? AND person_key = ? AND status = 'open'");
    $update->execute([$phone, api_now(), life_os_user_id(), $key]);
    return ['saved' => true, 'person' => $person, 'phone' => '+' . $phone, 'debts' => $open];
}

/** The reminder for what a person owes the user: who it goes to, what it says, and the lines behind the total. */
function debts_reminder(PDO $db, string $person, string $key): array
{
    $rows = array_values(array_filter(debts_rows($db, $key), fn ($row) => $row['direction'] === 'owed_to_me'));
    if ($rows === []) return ['ready' => false, 'message' => 'There is no open debt owed to the user by ' . $person . '.'];
    $name = (string) $rows[0]['person'];
    $phone = '';
    foreach ($rows as $row) if ((string) $row['phone'] !== '') { $phone = (string) $row['phone']; break; }
    if ($phone === '') return ['ready' => false, 'person' => $name, 'message' => 'There is no phone number for ' . $name . ' yet, so a reminder cannot be prepared. Ask the user for the number and use set_phone.'];
    $total = array_sum(array_map(fn ($row) => (int) $row['amount'], $rows));
    $lines = array_map(fn ($row) => ['amount' => (int) $row['amount'], 'note' => (string) $row['note']], $rows);
    return [
        'ready' => true, 'person' => $name, 'phone' => $phone, 'total' => $total, 'lines' => $lines,
        'draft' => 'Halo ' . $name . ', mau ingetin aja soal Rp' . number_format($total, 0, ',', '.') . ' yang kemarin ya. Kalau udah ditransfer kabarin aja. Makasih!',
    ];
}

function debts_remind(PDO $db, string $person, string $key): array
{
    $reminder = debts_reminder($db, $person, $key);
    if (!$reminder['ready']) return $reminder + ['sent' => false];
    return [
        'ready' => true, 'sent' => false, 'person' => $reminder['person'], 'to' => '+' . $reminder['phone'], 'total' => $reminder['total'],
        'draft' => $reminder['draft'], 'lines' => $reminder['lines'],
        'next' => 'Nothing has been sent. Show the draft to the user. Only if they explicitly say to send it, call send_reminder.',
    ];
}

/**
 * Sends the reminder through WAHA. The call that reaches this point has already been shown
 * to the user: the approval gate parks every send_reminder and, when it parks one, fills
 * `to` and `message` with what will go out (assistant_prepare_approval). Both must be there.
 */
function debts_send_reminder(PDO $db, array $config, string $person, string $key, array $input): array
{
    $to = waha_phone($input['to'] ?? '');
    $message = isset($input['message']) && is_string($input['message']) ? trim($input['message']) : '';
    if ($to === '' || $message === '') {
        $reminder = debts_reminder($db, $person, $key);
        throw new ApiException(409, 'approval_required', $reminder['ready'] ? 'A reminder is only sent after the user approves it. Use remind to show the draft first.' : (string) $reminder['message']);
    }
    waha_send_text($config, $to . '@c.us', $message);
    return ['sent' => true, 'person' => $person, 'to' => '+' . $to];
}
