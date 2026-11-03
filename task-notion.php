<?php

declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/task_notion.php';
life_os_require_auth();

/**
 * Task ↔ the user's Notion Task Database.
 *
 * Same contract as notepad-notion.php: reads come back as `{data: ...}`, failures as
 * `{error:{code,message,details}}`, and writes need the session CSRF token.
 */
header('Cache-Control: private, no-store');
try {
    $db = life_os_db();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    api_method(['GET', 'POST'], $method);

    if ($method === 'GET') {
        $source = task_notion_source($db);
        $limit = isset($_GET['limit']) ? max(1, min((int) $_GET['limit'], TASK_NOTION_PAGE_SIZE)) : TASK_NOTION_PAGE_SIZE;
        $list = task_notion_list($source['client'], $source['dataSourceId'], $limit);
        $list['tipeOptions'] = task_notion_tipe_options($source['client'], $source['dataSourceId']);
        api_json($list);
    }

    life_os_require_csrf(fn () => throw new ApiException(403, 'invalid_request_token', 'Invalid request token. Reload and try again.'));
    $body = api_body();
    $action = (string) ($body['action'] ?? '');
    unset($body['action']);

    if ($action === 'create') {
        api_fields($body, ['title', 'dueDate', 'tipe']);
        $source = task_notion_source($db);
        api_json(task_notion_create($source['client'], $source['dataSourceId'], $body), 201);
    }
    if ($action === 'update') {
        api_fields($body, ['id', 'title', 'done', 'dueDate', 'date', 'tipe']);
        $source = task_notion_source($db);
        $result = task_notion_update($source['client'], $body);
        // A habit's task ticked here checks the habit in (and unticked, out) straight away.
        if (array_key_exists('done', $body) && is_bool($body['done']) && is_string($body['id'] ?? null)) {
            require_once __DIR__ . '/lib/habit_notion.php';
            habit_notion_task_changed($db, $body['id'], $body['done']);
        }
        api_json($result);
    }
    if ($action === 'delete') {
        api_fields($body, ['id']);
        $source = task_notion_source($db);
        $result = task_notion_delete($source['client'], $body);
        // A habit's task deleted here is not made again that day.
        if (is_string($body['id'] ?? null)) {
            require_once __DIR__ . '/lib/habit_notion.php';
            habit_notion_task_deleted($db, $body['id']);
        }
        api_json($result);
    }
    throw new ApiException(422, 'validation_error', 'Unknown action.');
} catch (ApiException $error) {
    api_error($error->status, $error->errorCode, $error->getMessage(), $error->details);
} catch (NotionException $error) {
    error_log('LifeOS task notion: ' . $error->getMessage());
    api_error(502, 'notion_failed', $error->getMessage());
} catch (Throwable $error) {
    error_log('LifeOS task notion failed: ' . $error::class . ' ' . $error->getMessage());
    api_error(503, 'task_notion_failed', 'Notion tasks are unavailable right now. Please try again.');
}
