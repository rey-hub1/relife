<?php

declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/assistant.php';
life_os_require_auth();

header('Cache-Control: private, no-store');
try {
    $db = life_os_db();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    api_method(['GET', 'POST', 'DELETE'], $method);
    $config = assistant_config($db);

    if ($method === 'GET') {
        $view = (string) ($_GET['view'] ?? 'settings');
        if ($view === 'settings') api_json(assistant_settings_view($db));
        if ($view === 'jev') api_json(jev_catalog_view($config));
        if ($view === 'threads') api_json(['threads' => assistant_threads($db)]);
        if ($view === 'main') {
            $thread = assistant_main_thread($db);
            api_json([
                'thread' => $thread,
                'messages' => assistant_messages($db, $thread['id']),
                'pending' => assistant_pending_list($db, $thread['id']),
            ]);
        }
        if ($view === 'thread') {
            $threadId = assistant_thread_id($_GET['thread'] ?? null);
            $thread = assistant_thread($db, $threadId);
            api_json([
                'thread' => $thread,
                'messages' => assistant_messages($db, $threadId),
                'pending' => assistant_pending_list($db, $threadId),
            ]);
        }
        throw new ApiException(404, 'not_found', 'Unknown view.');
    }

    life_os_require_csrf(fn () => throw new ApiException(403, 'invalid_request_token', 'Invalid request token. Reload and try again.'));

    if ($method === 'DELETE') {
        api_json(assistant_delete_thread($db, assistant_thread_id($_GET['thread'] ?? null)));
    }

    $body = api_body();
    $action = (string) ($body['action'] ?? '');

    if ($action === 'save') api_json(assistant_save_settings($db, $body));

    if ($action === 'models') {
        api_fields($body, ['action', 'provider', 'base_url', 'api_key']);
        $provider = (string) ($body['provider'] ?? '');
        if (!isset(AI_PROVIDERS[$provider])) throw new ApiException(422, 'validation_error', 'Choose an AI provider.');
        $key = (string) ($body['api_key'] ?? '');
        if ($key === '' && $config['provider'] === $provider) $key = $config['key'];
        if ($key === '' && $provider !== 'openai_compatible') throw new ApiException(422, 'validation_error', 'Enter the API key first.');
        try {
            api_json(['models' => ai_list_models(['provider' => $provider, 'key' => $key, 'baseUrl' => (string) ($body['base_url'] ?? '')])]);
        } catch (AiException $error) {
            throw new ApiException(502, 'assistant_ai_failed', $error->getMessage());
        }
    }

    if ($action === 'new_thread') {
        api_fields($body, ['action', 'title']);
        if (assistant_is_main_title((string) ($body['title'] ?? ''))) throw new ApiException(422, 'validation_error', 'That name is reserved for the main conversation.');
        $threadId = assistant_create_thread($db, (string) ($body['title'] ?? ''));
        api_json(['thread' => assistant_thread($db, $threadId), 'messages' => [], 'pending' => []], 201);
    }

    if ($action === 'send') {
        api_fields($body, ['action', 'thread', 'message']);
        $message = trim((string) ($body['message'] ?? ''));
        if ($message === '') throw new ApiException(422, 'validation_error', 'Type something first.');
        if (mb_strlen($message) > 8000) throw new ApiException(422, 'validation_error', 'That message is too long.');
        $threadId = assistant_thread_id($body['thread'] ?? null);
        $thread = assistant_thread($db, $threadId);
        if ($thread['title'] === '') {
            $rename = $db->prepare('UPDATE assistant_threads SET title = ? WHERE id = ? AND user_id = ?');
            $rename->execute([assistant_title_from($message), $threadId, life_os_user_id()]);
        }
        assistant_append($db, $threadId, 'user', $message);
        set_time_limit(600);
        // A confident one-line ledger entry is written without a model call; anything
        // else goes to the model with Typesafe's reading attached as a hint.
        assistant_ui_take();
        $preflight = assistant_preflight($db, $threadId, $config, $message);
        $turn = $preflight['turn'];
        if ($turn === null) {
            $config['preflight_hint'] = $preflight['hint'];
            try {
                $turn = assistant_run_turn($db, $threadId, $config);
            } catch (AiException $error) {
                throw new ApiException(502, 'assistant_ai_failed', $error->getMessage());
            }
        }
        api_json([
            'thread' => assistant_thread($db, $threadId),
            'status' => $turn['status'],
            'reply' => $turn['reply'],
            'steps' => $turn['steps'],
            'actions' => assistant_ui_take(),
            'messages' => assistant_messages($db, $threadId),
            'pending' => $turn['pending'],
        ]);
    }

    if ($action === 'approve') {
        api_fields($body, ['action', 'thread', 'pending_id', 'approve']);
        $threadId = assistant_thread_id($body['thread'] ?? null);
        assistant_thread($db, $threadId);
        $approve = ($body['approve'] ?? false) === true;
        $result = assistant_pending_resolve($db, $threadId, $config, (int) ($body['pending_id'] ?? 0), $approve);
        $turn = null;
        if ($approve && $result['ok']) {
            set_time_limit(600);
            try {
                // Let the model narrate what happened, with the tool output already in context.
                $turn = assistant_run_turn($db, $threadId, $config);
            } catch (AiException $error) {
                $turn = null;
            }
        }
        api_json([
            'thread' => assistant_thread($db, $threadId),
            'approved' => $approve,
            'result' => $result,
            'status' => $turn['status'] ?? 'done',
            'reply' => $turn['reply'] ?? ($approve ? $result['result'] : 'Cancelled.'),
            'messages' => assistant_messages($db, $threadId),
            'pending' => assistant_pending_list($db, $threadId),
        ]);
    }

    throw new ApiException(422, 'validation_error', 'Unknown action.');
} catch (ApiException $error) {
    api_error($error->status, $error->errorCode, $error->getMessage());
} catch (Throwable $error) {
    error_log('LifeOS assistant failed: ' . $error::class . ' ' . $error->getMessage());
    api_error(503, 'assistant_failed', 'The assistant is unavailable right now. Please try again.');
}
