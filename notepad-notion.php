<?php

declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/notepad_notion.php';
require_once __DIR__ . '/lib/notepad_main.php';
life_os_require_auth();

/**
 * Notepad ↔ the user's Notion Notes Database.
 *
 * Read views come back as `{data: ...}` and failures as `{error:{code,message,details}}`,
 * which is what public_html/notepad/static/app.js reads. Writes need the session CSRF
 * token, exactly like the sibling browser endpoints.
 */
header('Cache-Control: private, no-store');
try {
    $db = life_os_db();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    api_method(['GET', 'POST'], $method);

    if ($method === 'GET') {
        $view = (string) ($_GET['view'] ?? 'list');
        // Notes utama lives in the user's state, so it works even before Notion is connected.
        if ($view === 'main') api_json(['items' => notepad_main_items($db)]);
        if ($view === 'list') {
            $source = notepad_notion_source($db);
            $limit = isset($_GET['limit']) ? max(1, min((int) $_GET['limit'], NOTEPAD_NOTION_PAGE_SIZE)) : NOTEPAD_NOTION_PAGE_SIZE;
            api_json(notepad_notion_list($source['client'], $source['dataSourceId'], $limit));
        }
        if ($view === 'note') {
            $source = notepad_notion_source($db);
            api_json(notepad_notion_note($source['client'], (string) ($_GET['id'] ?? '')));
        }
        throw new ApiException(404, 'not_found', 'Unknown view.');
    }

    life_os_require_csrf(fn () => throw new ApiException(403, 'invalid_request_token', 'Invalid request token. Reload and try again.'));
    $body = api_body();
    $action = (string) ($body['action'] ?? '');
    unset($body['action']);

    if ($action === 'create') {
        api_fields($body, ['title', 'select', 'body']);
        $source = notepad_notion_source($db);
        api_json(notepad_notion_create($source['client'], $source['dataSourceId'], $body), 201);
    }
    if ($action === 'update') {
        api_fields($body, ['id', 'title', 'select', 'body']);
        if (!array_key_exists('title', $body) && !array_key_exists('select', $body) && !array_key_exists('body', $body)) {
            throw new ApiException(422, 'validation_error', 'Send a title, a select or a body to update.');
        }
        $source = notepad_notion_source($db);
        api_json(notepad_notion_update($source['client'], $body));
    }
    if ($action === 'main_special') {
        api_fields($body, ['id', 'special']);
        if (!is_bool($body['special'] ?? null)) throw new ApiException(422, 'validation_error', 'special must be true or false.');
        $item = notepad_main_set_special($db, notepad_main_id($body['id'] ?? null), $body['special']);
        if ($item === null) throw new ApiException(404, 'not_found', 'That note is not in Notes utama.');
        api_json($item);
    }
    if ($action === 'main_remove') {
        api_fields($body, ['id']);
        if (!notepad_main_remove($db, notepad_main_id($body['id'] ?? null))) throw new ApiException(404, 'not_found', 'That note is not in Notes utama.');
        api_json(['removed' => true]);
    }
    if ($action === 'delete') {
        api_fields($body, ['id']);
        $source = notepad_notion_source($db);
        api_json(notepad_notion_delete($source['client'], $body));
    }
    throw new ApiException(422, 'validation_error', 'Unknown action.');
} catch (ApiException $error) {
    api_error($error->status, $error->errorCode, $error->getMessage(), $error->details);
} catch (NotionException $error) {
    error_log('LifeOS notepad notion: ' . $error->getMessage());
    api_error(502, 'notion_failed', $error->getMessage());
} catch (Throwable $error) {
    error_log('LifeOS notepad notion failed: ' . $error::class . ' ' . $error->getMessage());
    api_error(503, 'notepad_notion_failed', 'Notion notes are unavailable right now. Please try again.');
}
