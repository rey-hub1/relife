<?php

declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/credit.php';
life_os_require_auth();

/**
 * Finance → Credit: debts and recurring bills, listed and added by hand.
 *
 * Same contract as moneyline-notion.php: reads come back as `{data: ...}`, failures as
 * `{error:{code,message,details}}`, writes need the session CSRF token.
 */
header('Cache-Control: private, no-store');
try {
    $db = life_os_db();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    api_method(['GET', 'POST'], $method);
    $config = assistant_config($db);

    if ($method === 'GET') api_json(credit_state($db, $config));

    life_os_require_csrf(fn () => throw new ApiException(403, 'invalid_request_token', 'Invalid request token. Reload and try again.'));
    $body = api_body();
    $action = (string) ($body['action'] ?? '');
    unset($body['action']);
    api_json(credit_action($db, $config, $action, $body));
} catch (ApiException $error) {
    api_error($error->status, $error->errorCode, $error->getMessage(), $error->details);
} catch (NotionException $error) {
    error_log('LifeOS credit notion: ' . $error->getMessage());
    api_error(502, 'notion_failed', $error->getMessage());
} catch (Throwable $error) {
    error_log('LifeOS credit failed: ' . $error::class . ' ' . $error->getMessage());
    api_error(503, 'credit_failed', 'Credit is unavailable right now. Please try again.');
}
