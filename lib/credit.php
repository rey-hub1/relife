<?php

declare(strict_types=1);

require_once __DIR__ . '/assistant.php';

/**
 * The Credit tab in Finance: the same debts and recurring bills the Assistant manages, with
 * forms to add them by hand. Nothing here has rules of its own. Every action goes through
 * the Assistant's functions, so a debt added on this page moves the wallet exactly as one
 * added in chat does, and the two always agree.
 *
 * The one difference is the amount: chat treats a bare 50 as fifty thousand, this page has
 * a field for full rupiah and keeps what was typed (config `exact_amounts`).
 */

/** @return array<string,mixed> */
function credit_state(PDO $db, array $config): array
{
    $query = $db->prepare("SELECT * FROM assistant_debts WHERE user_id = ? AND status = 'open' ORDER BY created_at, id");
    $query->execute([life_os_user_id()]);
    $debts = array_map(fn ($row) => [
        'id' => (int) $row['id'], 'person' => (string) $row['person'], 'side' => $row['direction'] === 'owed_to_me' ? 'owed' : 'owe',
        'direction' => (string) $row['direction'], 'amount' => (int) $row['amount'], 'original' => (int) $row['original_amount'],
        'note' => (string) $row['note'], 'dueDate' => (string) $row['due_date'], 'wallet' => (string) $row['wallet'], 'phone' => (string) $row['phone'],
    ], $query->fetchAll());

    $recurring = array_map(fn ($row) => [
        'name' => (string) $row['name'], 'amount' => (int) $row['amount'], 'wallet' => (string) $row['wallet'], 'category' => (string) $row['category'],
        'day' => (int) $row['day_of_month'], 'active' => (int) $row['active'] === 1, 'lastCharged' => (string) $row['last_charged'],
    ], (function () use ($db) {
        $list = $db->prepare('SELECT * FROM assistant_recurring WHERE user_id = ? ORDER BY day_of_month, name');
        $list->execute([life_os_user_id()]);
        return $list->fetchAll();
    })());

    // Wallet choices come from the MoneyLine ledger. Without Notion the page still lists and
    // can record an unpaid purchase, which needs no wallet.
    $wallets = [];
    $notice = '';
    if ((string) ($config['notion_token'] ?? '') === '') {
        $notice = 'Notion is not connected, so wallets cannot be chosen. Add the token in Settings → Assistant. Unpaid purchases can still be recorded.';
    } else {
        try {
            $client = assistant_notion_client($config);
            $wallets = moneyline_options($client, notion_app_data_source_id($client, 'moneyline'))['wallet'];
        } catch (ApiException | NotionException $error) {
            $notice = $error->getMessage();
        }
    }
    return ['debts' => $debts, 'recurring' => $recurring, 'wallets' => $wallets, 'notice' => $notice, 'categories' => ['Tagihan', 'Makan', 'Transport', 'Belanja', 'Lainnya']];
}

/** @return array<string,mixed> */
function credit_action(PDO $db, array $config, string $action, array $body): array
{
    $config = ['exact_amounts' => true] + $config;
    $pick = fn (array $keys) => array_intersect_key($body, array_flip($keys));
    switch ($action) {
        case 'debt_add':
            api_fields($body, ['person', 'direction', 'amount', 'wallet', 'note', 'due_date', 'phone']);
            return assistant_debts(['action' => 'add'] + $pick(['person', 'direction', 'amount', 'wallet', 'note', 'due_date', 'phone']), $db, $config);
        case 'debt_paid':
            api_fields($body, ['person', 'direction', 'amount', 'wallet']);
            return assistant_debts(['action' => 'paid'] + $pick(['person', 'direction', 'amount', 'wallet']), $db, $config);
        case 'debt_delete':
            api_fields($body, ['person', 'direction']);
            return assistant_debts(['action' => 'delete'] + $pick(['person', 'direction']), $db, $config);
        case 'debt_phone':
            api_fields($body, ['person', 'phone']);
            return assistant_debts(['action' => 'set_phone'] + $pick(['person', 'phone']), $db, $config);
        case 'recurring_add':
            api_fields($body, ['name', 'amount', 'wallet', 'day_of_month', 'category']);
            return assistant_recurring(['action' => 'add'] + $pick(['name', 'amount', 'wallet', 'day_of_month', 'category']), $db, $config);
        case 'recurring_stop':
        case 'recurring_resume':
            api_fields($body, ['name']);
            return assistant_recurring(['action' => substr($action, 10)] + $pick(['name']), $db, $config);
        case 'recurring_delete':
            api_fields($body, ['name']);
            return recurring_delete($db, assistant_required($body, 'name'));
    }
    throw new ApiException(422, 'validation_error', 'Unknown action.');
}
