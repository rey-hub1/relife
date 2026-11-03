<?php

declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/moneyline_notion.php';
life_os_require_auth();

/**
 * Finance ↔ the user's Notion MoneyLine ledger.
 *
 * Same contract as notepad-notion.php and task-notion.php: reads come back as
 * `{data: ...}`, failures as `{error:{code,message,details}}`, writes need the session
 * CSRF token.
 */
header('Cache-Control: private, no-store');
try {
    $db = life_os_db();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    api_method(['GET', 'POST'], $method);

    if ($method === 'GET') {
        $source = moneyline_source($db);
        api_json(moneyline_summary($source['client'], $source['dataSourceId'], $_GET['month'] ?? null));
    }

    life_os_require_csrf(fn () => throw new ApiException(403, 'invalid_request_token', 'Invalid request token. Reload and try again.'));
    $body = api_body();
    $action = (string) ($body['action'] ?? '');
    unset($body['action']);

    if ($action === 'create') {
        api_fields($body, ['name', 'amount', 'type', 'category', 'wallet', 'date']);
        $source = moneyline_source($db);
        api_json(moneyline_create($source['client'], $source['dataSourceId'], $body), 201);
    }
    if ($action === 'delete') {
        api_fields($body, ['id']);
        $source = moneyline_source($db);
        api_json(moneyline_delete($source['client'], $body));
    }
    throw new ApiException(422, 'validation_error', 'Unknown action.');
} catch (ApiException $error) {
    api_error($error->status, $error->errorCode, $error->getMessage(), $error->details);
} catch (NotionException $error) {
    error_log('LifeOS moneyline notion: ' . $error->getMessage());
    api_error(502, 'notion_failed', $error->getMessage());
} catch (Throwable $error) {
    error_log('LifeOS moneyline notion failed: ' . $error::class . ' ' . $error->getMessage());
    api_error(503, 'moneyline_notion_failed', 'Notion MoneyLine is unavailable right now. Please try again.');
}
