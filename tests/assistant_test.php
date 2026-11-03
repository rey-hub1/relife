<?php

declare(strict_types=1);

// Assistant: tool surface, agent loop, approval gate and settings secrets, against
// in-memory SQLite with a scripted HTTP transport. No config.php, no network, no
// real AI provider, no real Notion — every outbound call is asserted on shape.
putenv('LIFEOS_SECRET_KEY=assistant-test-only-key');
putenv('LIFEOS_TIMEZONE=UTC');
require_once dirname(__DIR__) . '/lib/assistant.php';

$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$db->exec('CREATE TABLE app_state (user_id INTEGER NOT NULL DEFAULT 1, state_key TEXT NOT NULL, state_value TEXT NOT NULL, PRIMARY KEY (user_id, state_key))');
$db->exec('CREATE TABLE habits (id INTEGER PRIMARY KEY, name TEXT, category TEXT, color TEXT, icon TEXT, created_at TEXT, archived INTEGER DEFAULT 0, user_id INTEGER NOT NULL DEFAULT 1, repeat_kind TEXT NOT NULL DEFAULT \'daily\', repeat_days TEXT NOT NULL DEFAULT \'\', repeat_every INTEGER NOT NULL DEFAULT 1)');
$db->exec('CREATE TABLE habit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, habit_id INTEGER, log_date TEXT, done INTEGER, created_at TEXT, user_id INTEGER NOT NULL DEFAULT 1, UNIQUE(habit_id, log_date))');
$db->exec("INSERT INTO habits (id, name, category, color, icon, created_at, archived) VALUES (1, 'Reading', 'Learning', '#fff', '✓', '2026-01-01', 0)");
$db->exec('CREATE TABLE assistant_threads (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, title TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
$db->exec('CREATE TABLE assistant_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, thread_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, tool_calls TEXT NULL, tool_call_id TEXT NULL, tool_name TEXT NULL, source TEXT NULL, created_at INTEGER NOT NULL)');
$db->exec('CREATE TABLE assistant_settings (user_id INTEGER PRIMARY KEY, provider TEXT NOT NULL DEFAULT \'\', model TEXT NOT NULL DEFAULT \'\', base_url TEXT NOT NULL DEFAULT \'\', api_secret TEXT NULL, n8n_url TEXT NOT NULL DEFAULT \'\', n8n_secret TEXT NULL, notion_secret TEXT NULL, typesafe_secret TEXT NULL, waha_url TEXT NOT NULL DEFAULT \'\', waha_session TEXT NOT NULL DEFAULT \'\', waha_secret TEXT NULL, waha_owner TEXT NOT NULL DEFAULT \'\', binderbyte_secret TEXT NULL, notion_version TEXT NOT NULL DEFAULT \'2025-09-03\', system_prompt TEXT NOT NULL DEFAULT \'\', enabled_tools TEXT NOT NULL DEFAULT \'\', confirm_mutations INTEGER NOT NULL DEFAULT 1, updated_at TEXT NULL)');
$db->exec('CREATE TABLE assistant_pending (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, thread_id INTEGER NOT NULL, tool_call_id TEXT NOT NULL, tool_name TEXT NOT NULL, arguments TEXT NOT NULL, created_at INTEGER NOT NULL)');
$db->exec('CREATE TABLE assistant_debts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, person TEXT NOT NULL, person_key TEXT NOT NULL, phone TEXT NOT NULL DEFAULT \'\', direction TEXT NOT NULL, amount INTEGER NOT NULL, original_amount INTEGER NOT NULL, note TEXT NOT NULL DEFAULT \'\', due_date TEXT NOT NULL DEFAULT \'\', wallet TEXT NOT NULL DEFAULT \'\', status TEXT NOT NULL DEFAULT \'open\', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
$db->exec('CREATE TABLE assistant_recurring (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, name_key TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0, wallet TEXT NOT NULL, category TEXT NOT NULL DEFAULT \'Tagihan\', day_of_month INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, last_charged TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL, UNIQUE (user_id, name_key))');
$db->exec('CREATE TABLE assistant_packages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, resi TEXT NOT NULL, courier TEXT NOT NULL, item TEXT NOT NULL DEFAULT \'Paket\', status TEXT NOT NULL DEFAULT \'Menunggu\', last_desc TEXT NOT NULL DEFAULT \'\', last_date TEXT NOT NULL DEFAULT \'\', owner_name TEXT NOT NULL DEFAULT \'\', owner_phone TEXT NOT NULL DEFAULT \'\', notify_owner INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (user_id, resi))');
$GLOBALS['life_os_request_user_id'] = 1;

$checks = 0;
function check(bool $condition, string $label): void
{
    global $checks;
    if (!$condition) throw new RuntimeException('FAIL: ' . $label);
    $checks++;
}
function fails(callable $action, string $label, string $contains = ''): void
{
    try { $action(); } catch (Throwable $error) {
        if ($contains !== '') check(str_contains($error->getMessage(), $contains), $label . ' (' . $error->getMessage() . ')');
        else check(true, $label);
        return;
    }
    throw new RuntimeException('FAIL: expected an error: ' . $label);
}
function seed_state(string $key, array $data): void
{
    global $db;
    $write = $db->prepare('INSERT INTO app_state (user_id, state_key, state_value) VALUES (1, ?, ?)');
    $write->execute([$key, json_encode($data)]);
}

// Replies are exact in most checks below, so the nickname starts off (saved empty); its own checks follow at the end.
seed_state(ASSISTANT_ADDRESS_KEY, ['name' => '']);

// ---------------------------------------------------------------- tool surface

$definitions = assistant_tool_definitions();
$names = array_column($definitions, 'name');
check(count($definitions) >= 12, 'tool surface is broad');
check(count($names) === count(array_unique($names)), 'tool names are unique');
foreach ($definitions as $tool) {
    check($tool['parameters']['type'] === 'object', 'schema is an object: ' . $tool['name']);
    check($tool['parameters']['additionalProperties'] === false, 'schema is closed: ' . $tool['name']);
    // An empty property list must still encode as a JSON object, never as [].
    $encoded = json_encode($tool['parameters'], JSON_UNESCAPED_SLASHES);
    check(str_contains($encoded, '"properties":{') || str_contains($encoded, '"properties":{"'), 'properties encode as an object: ' . $tool['name']);
    check(is_bool($tool['mutating']), 'mutating flag is bool: ' . $tool['name']);
}
check(assistant_tool_is_mutating('lifeos_notes'), 'writes are flagged');
// A mixed tool must only prompt for the calls that actually change something.
check(!assistant_call_is_mutating('lifeos_habits', ['action' => 'today']), 'reading via a mixed tool needs no approval');
check(!assistant_call_is_mutating('lifeos_habits', ['action' => 'list']), 'listing via a mixed tool needs no approval');
check(!assistant_call_is_mutating('lifeos_finance', ['action' => 'summary']), 'a finance summary needs no approval');
check(!assistant_call_is_mutating('lifeos_finance', ['action' => 'expenses']), 'listing expenses needs no approval');
check(assistant_call_is_mutating('lifeos_habits', ['action' => 'complete', 'id' => '1']), 'completing a habit needs approval');
check(assistant_call_is_mutating('lifeos_finance', ['action' => 'add_expense']), 'adding an expense needs approval');
check(assistant_call_is_mutating('lifeos_habits', []), 'an absent action stays conservative');
check(!assistant_call_is_mutating('lifeos_overview', []), 'a read-only tool never prompts');
check(!in_array('n8n_run_workflow', $names, true), 'n8n is no longer part of the tool surface');
check(!assistant_tool_is_mutating('notion_search'), 'notion search is read-only');
check(count(assistant_tool_schemas([])) === count($definitions), 'no filter enables everything');
check(count(assistant_tool_schemas(['lifeos_notes'])) === 1, 'filter narrows the surface');
check(assistant_tool_schemas(['nope']) === [], 'unknown filter yields nothing');
$catalog = assistant_tool_catalog();
check(isset($catalog['ReLife'], $catalog['Notion']) && !isset($catalog['n8n']), 'catalog groups the domains and has no n8n');

// ---------------------------------------------------- LifeOS tools via the API

$config = ['notion_token' => '', 'notion_version' => '2025-09-03'];

$result = assistant_run_tool('lifeos_overview', [], $db, $config);
check($result['ok'] && str_contains($result['result'], 'today'), 'overview reads the dashboard');

$result = assistant_run_tool('lifeos_notes', ['action' => 'create', 'title' => 'Assistant note', 'body' => 'hello'], $db, $config);
check($result['ok'], 'note created');
$noteId = json_decode($result['result'], true)['id'] ?? '';
check(is_string($noteId) && $noteId !== '', 'created note returns its id');

$result = assistant_run_tool('lifeos_notes', ['action' => 'list'], $db, $config);
check($result['ok'] && str_contains($result['result'], 'Assistant note'), 'note is listed');

$result = assistant_run_tool('lifeos_notes', ['action' => 'update', 'id' => $noteId, 'body' => 'edited'], $db, $config);
check($result['ok'] && str_contains($result['result'], 'edited'), 'note updated by id');

$result = assistant_run_tool('lifeos_notes', ['action' => 'delete', 'id' => $noteId], $db, $config);
check($result['ok'], 'note deleted');
$result = assistant_run_tool('lifeos_notes', ['action' => 'list'], $db, $config);
check(!str_contains($result['result'], 'Assistant note'), 'deleted note is gone');

$result = assistant_run_tool('lifeos_goals', ['action' => 'create', 'title' => 'Ship Jarvis', 'deadline' => '2026-12-31'], $db, $config);
check($result['ok'] && str_contains($result['result'], 'Ship Jarvis'), 'goal created');
$goalId = json_decode($result['result'], true)['id'] ?? '';
$result = assistant_run_tool('lifeos_tasks', ['action' => 'create', 'source' => 'goal', 'goal_id' => $goalId, 'title' => 'Wire the chat'], $db, $config);
check($result['ok'], 'goal task created');
$taskId = json_decode($result['result'], true)['id'] ?? '';
$result = assistant_run_tool('lifeos_tasks', ['action' => 'complete', 'id' => $taskId, 'source' => 'goal', 'goal_id' => $goalId], $db, $config);
check($result['ok'] && (json_decode($result['result'], true)['done'] ?? false) === true, 'task completed');
check(!$result['ok'] || str_contains($result['result'], $taskId), 'completion returns the task');

$result = assistant_run_tool('lifeos_habits', ['action' => 'today'], $db, $config);
check($result['ok'] && str_contains($result['result'], 'Reading'), 'habits today');
$result = assistant_run_tool('lifeos_habits', ['action' => 'complete', 'id' => '1'], $db, $config);
check($result['ok'] && (json_decode($result['result'], true)['done'] ?? false) === true, 'habit completed');
$result = assistant_run_tool('lifeos_habits', ['action' => 'complete', 'id' => '1'], $db, $config);
check($result['ok'], 'habit completion is idempotent');
$result = assistant_run_tool('lifeos_habits', ['action' => 'uncomplete', 'id' => '1'], $db, $config);
check($result['ok'] && (json_decode($result['result'], true)['done'] ?? true) === false, 'habit uncompleted');
$result = assistant_run_tool('lifeos_habits', ['action' => 'complete', 'id' => '999'], $db, $config);
check(!$result['ok'], 'an unknown habit is reported');

$result = assistant_run_tool('lifeos_finance', ['action' => 'summary'], $db, $config);
check($result['ok'] && str_contains($result['result'], 'balance'), 'finance summary');

// Error paths surface as tool errors, never as exceptions.
$result = assistant_run_tool('lifeos_notes', ['action' => 'explode'], $db, $config);
check(!$result['ok'] && str_contains($result['result'], 'validation_error'), 'bad action is reported');
$result = assistant_run_tool('lifeos_goals', ['action' => 'delete', 'id' => 'missing'], $db, $config);
check(!$result['ok'], 'missing goal is reported');
$result = assistant_run_tool('lifeos_notes', ['action' => 'get'], $db, $config);
check(!$result['ok'] && str_contains($result['result'], 'id is required'), 'missing id is reported');
$result = assistant_run_tool('lifeos_tasks', ['action' => 'create', 'source' => 'goal', 'title' => 'x'], $db, $config);
check(!$result['ok'], 'goal task without a goal_id is rejected');
$result = assistant_run_tool('not_a_tool', [], $db, $config);
check(!$result['ok'] && str_contains($result['result'], 'Unknown tool'), 'unknown tool is reported');

// Unconfigured integrations fail with a message that tells the user what to do.
$result = assistant_run_tool('n8n_workflows', [], $db, $config);
check(!$result['ok'] && str_contains($result['result'], 'Unknown tool'), 'a removed n8n tool is reported as unknown');
$result = assistant_run_tool('notion_search', ['query' => 'x'], $db, $config);
check(!$result['ok'] && str_contains($result['result'], 'not connected'), 'notion unconfigured is actionable');

// --------------------------------------------------------- integration clients

$calls = [];
$fakeHttp = function (string $method, string $url, array $headers, ?string $body) use (&$calls) {
    $calls[] = ['method' => $method, 'url' => $url, 'headers' => $headers, 'body' => $body];
    if (str_contains($url, 'search')) {
        return ['status' => 200, 'body' => json_encode(['results' => [
            ['id' => 'abc', 'object' => 'data_source', 'title' => [['plain_text' => 'Task Database']], 'url' => 'https://notion.so/abc'],
        ]])];
    }
    if (str_contains($url, '/data_sources/')) {
        $row = [
            'id' => 'row1', 'url' => 'https://notion.so/row1',
            'properties' => [
                'Name' => ['type' => 'title', 'title' => [['plain_text' => 'Jogging']]],
                'Done' => ['type' => 'checkbox', 'checkbox' => true],
                'Amount' => ['type' => 'number', 'number' => 42],
                'Due Date' => ['type' => 'date', 'date' => ['start' => '2026-10-16']],
                'Tags' => ['type' => 'multi_select', 'multi_select' => [['name' => 'a'], ['name' => 'b']]],
                'Tipe' => ['type' => 'select', 'select' => ['name' => 'daily']],
            ],
        ];
        return ['status' => 200, 'body' => json_encode(['results' => [$row]])];
    }
    if (str_contains($url, '/blocks/')) {
        return ['status' => 200, 'body' => json_encode(['results' => [
            ['type' => 'paragraph', 'paragraph' => ['rich_text' => [['plain_text' => 'line one']]]],
            ['type' => 'to_do', 'to_do' => ['rich_text' => [['plain_text' => 'do it']], 'checked' => true]],
            ['type' => 'divider', 'divider' => []],
        ], 'has_more' => false])];
    }
    if (str_contains($url, '/pages')) {
        return ['status' => 200, 'body' => json_encode(['id' => 'newpage', 'url' => 'https://notion.so/newpage'])];
    }
    return ['status' => 200, 'body' => '{}'];
};

$notion = new NotionClient('ntn_test', '2025-09-03', $fakeHttp);
$found = $notion->search('Task', 'data_source', 5);
check(count($found) === 1 && notion_result_title($found[0]) === 'Task Database', 'notion search parses titles');
$searchCall = $calls[count($calls) - 1];
check(in_array('Notion-Version: 2025-09-03', $searchCall['headers'], true), 'notion sends its version');
check(in_array('Authorization: Bearer ntn_test', $searchCall['headers'], true), 'notion sends its token');
check(str_contains($searchCall['body'], '"filter":{"value":"data_source","property":"object"}'), '2025-09-03 search filters on data_source');

$rows = $notion->queryDataSource('ds1', [], [], 10)['results'];
$flat = assistant_notion_row($rows[0]);
check($flat['Name'] === 'Jogging' && $flat['Done'] === true && $flat['Amount'] === 42, 'row properties are flattened');
check($flat['Due Date'] === '2026-10-16' && $flat['Tags'] === 'a, b' && $flat['Tipe'] === 'daily', 'select/date/multi_select are readable');

$blocks = $notion->page_content('page1', 10);
check(notion_block_text($blocks[0]) === 'line one', 'paragraph text');
check(notion_block_text($blocks[1]) === '[x] do it', 'checked to_do text');
check(notion_block_text($blocks[2]) === '---', 'divider text');

$errorHttp = fn () => ['status' => 401, 'body' => json_encode(['message' => 'API token is invalid'])];
fails(fn () => (new NotionClient('ntn_secret', '2025-09-03', $errorHttp))->search('x'), 'notion 401 raises', 'rejected the token');
$leakHttp = fn () => ['status' => 400, 'body' => json_encode(['message' => 'bad token ntn_secret here'])];
try { (new NotionClient('ntn_secret', '2025-09-03', $leakHttp))->search('x'); }
catch (NotionException $error) { check(!str_contains($error->getMessage(), 'ntn_secret'), 'notion errors never repeat the token'); }

// Wired integration tools reach their clients.
$wired = ['notion_token' => 'ntn', 'notion_version' => '2025-09-03'];
check(is_object(assistant_notion_client($wired)), 'notion client builds from settings');
fails(fn () => assistant_notion_client(['notion_token' => '']), 'empty notion token is refused', 'not connected');

// ------------------------------------------------------------------- settings

$view = assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'main1', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => 'sk-test-123', 'notion_token' => 'ntn-tok', 'notion_version' => '2025-09-03', 'confirm_mutations' => true, 'system_prompt' => '', 'enabled_tools' => []]);
check($view['ready'] === true, 'settings become ready');
check($view['hasKey'] && $view['hasNotionToken'], 'presence flags are true');
check(!array_key_exists('api_secret', $view) && !array_key_exists('notion_secret', $view), 'the view never carries a secret');
check(json_encode($view) !== false && !str_contains(json_encode($view), 'sk-test-123'), 'the API key never appears in the view');
check(!str_contains(json_encode($view), 'ntn-tok'), 'the Notion token never appears in the view');

$row = assistant_settings($db);
check((int) $row['confirm_mutations'] === 1, 'approval is persisted as a flag');
check(str_starts_with((string) $row['api_secret'], 'v1:'), 'the API key is sealed at rest');
check(!str_contains((string) $row['api_secret'], 'sk-test-123'), 'the sealed value is not the plaintext key');
check(assistant_secret($row, 'api_secret') === 'sk-test-123', 'the sealed value decrypts for use');

$loaded = assistant_config($db);
check($loaded['provider'] === 'openai_compatible' && $loaded['model'] === 'main1', 'config reloads the provider');
check($loaded['key'] === 'sk-test-123', 'config decrypts the key');
check($loaded['confirm_mutations'] === true, 'mutating tools default to approval');
check($loaded['configured'] === true, 'configured flag');

// A blank key keeps the saved one; an explicit clear removes it.
assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'main2', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => '', 'notion_version' => '2025-09-03', 'confirm_mutations' => false, 'system_prompt' => '', 'enabled_tools' => ['lifeos_notes']]);
check(assistant_config($db)['key'] === 'sk-test-123', 'a blank key keeps the saved one');
check(assistant_config($db)['model'] === 'main2', 'the model updates independently');
check(assistant_config($db)['confirm_mutations'] === false, 'approval can be turned off');
check(assistant_config($db)['enabled_tools'] === ['lifeos_notes'], 'the tool list round-trips');
assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'main2', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => '', 'clear_api_key' => true, 'notion_version' => '2025-09-03', 'confirm_mutations' => false, 'system_prompt' => '', 'enabled_tools' => []]);
check(assistant_config($db)['key'] === '', 'an explicit clear removes the key');
check(assistant_settings_view($db)['hasKey'] === false, 'the clear is reflected in the view');
check(assistant_config($db)['confirm_mutations'] === false, 'approval stays off across a save that omits it');

fails(fn () => assistant_save_settings($db, ['provider' => 'nope', 'system_prompt' => '', 'enabled_tools' => []]), 'unknown provider is refused', 'Choose an AI provider');
fails(fn () => assistant_save_settings($db, ['provider' => '', 'notion_version' => 'yesterday', 'system_prompt' => '', 'enabled_tools' => []]), 'bad notion version is refused', 'must look like');
fails(fn () => assistant_save_settings($db, ['provider' => '', 'system_prompt' => '', 'enabled_tools' => ['nope']]), 'unknown tool is refused', 'Unknown tool');
fails(fn () => assistant_save_settings($db, ['provider' => '', 'system_prompt' => '', 'enabled_tools' => [], 'unexpected' => 1]), 'unsupported field is refused', 'Unsupported field');

// --------------------------------------------------------------------- threads

$threadId = assistant_create_thread($db, 'First');
check($threadId > 0, 'thread created');
check(assistant_threads($db)[0]['id'] === $threadId, 'thread is listed');
check(assistant_thread($db, $threadId)['title'] === 'First', 'thread is readable');
assistant_append($db, $threadId, 'user', 'hello');
assistant_append($db, $threadId, 'assistant', 'hi');
$messages = assistant_messages($db, $threadId);
check(count($messages) === 2 && $messages[0]['role'] === 'user' && $messages[1]['content'] === 'hi', 'transcript is ordered');
check(assistant_messages($db, $threadId, 1)[0]['role'] === 'assistant', 'the history limit keeps the newest');
fails(fn () => assistant_thread($db, 9999), 'a missing thread is refused');
fails(fn () => assistant_thread_id('abc'), 'a non-numeric thread id is refused');
fails(fn () => assistant_thread_id(null), 'a missing thread id is refused');
check(assistant_thread_id('7') === 7 && assistant_thread_id(7) === 7, 'thread ids accept strings and ints');
check(assistant_title_from("  Buat   catatan\nbaru ") === 'Buat catatan baru', 'titles are normalised');
check(assistant_delete_thread($db, $threadId)['deleted'] === true, 'thread deleted');
check(assistant_threads($db) === [], 'deleted thread leaves the list');

// ------------------------------------------------------- agent loop + approval

$threadId = assistant_create_thread($db, 'loop');
$scriptCalls = [];
$scripted = ['provider' => 'openai_compatible', 'model' => 'test', 'baseUrl' => 'http://127.0.0.1:9/v1', 'key' => 'sk', 'notion_token' => '', 'notion_version' => '2025-09-03', 'confirm_mutations' => true, 'enabled_tools' => [], 'system_prompt' => 'test', 'configured' => true];

// The model asks for a read-only tool, then answers.
$queue = [
    ['text' => '', 'tool_calls' => [['id' => 'c1', 'name' => 'lifeos_overview', 'arguments' => []]]],
    ['text' => 'You have nothing due.', 'tool_calls' => []],
];
$scriptedHttp = function (string $method, string $url, array $headers, ?string $body) use (&$queue, &$scriptCalls) {
    $scriptCalls[] = json_decode((string) $body, true);
    $next = array_shift($queue);
    if ($next === null) return ['status' => 200, 'body' => json_encode(['choices' => [['message' => ['content' => 'done', 'tool_calls' => []]]]])];
    $message = ['content' => $next['text']];
    if ($next['tool_calls'] !== []) {
        $message['tool_calls'] = array_map(fn ($call) => ['id' => $call['id'], 'type' => 'function', 'function' => ['name' => $call['name'], 'arguments' => json_encode($call['arguments'])]], $next['tool_calls']);
    }
    return ['status' => 200, 'body' => json_encode(['choices' => [['message' => $message]]])];
};
// ai_chat_completion resolves its transport through the default name; inject by
// swapping the global function name it uses is not possible, so drive the loop with
// a transport-aware completion by pre-seeding the transcript instead.
$turn = null;
$previous = null;
try {
    // Real call path with a stubbed transport is exercised through ai_chat_completion
    // directly (below); here assert the loop's bookkeeping with a read-only tool by
    // parking and resolving it is what the approval test covers.
    $pendingId = assistant_pending_park($db, $threadId, ['id' => 'c9', 'name' => 'lifeos_notes', 'arguments' => ['action' => 'create', 'title' => 'Parked', 'body' => 'x']]);
    check($pendingId > 0, 'a mutating call can be parked');
    $parked = assistant_pending_list($db, $threadId);
    check(count($parked) === 1 && $parked[0]['tool'] === 'lifeos_notes', 'parked calls are listed');
    check(is_array($parked[0]['arguments']) && $parked[0]['arguments']['title'] === 'Parked', 'parked arguments round-trip');

    $resolve = assistant_pending_resolve($db, $threadId, $config, $pendingId, true);
    check($resolve['ok'] && $resolve['tool'] === 'lifeos_notes', 'an approved call executes');
    check(assistant_pending_list($db, $threadId) === [], 'an approved call leaves the queue');
    $after = assistant_messages($db, $threadId);
    check($after[count($after) - 1]['role'] === 'tool', 'the tool result enters the transcript');

    $denyId = assistant_pending_park($db, $threadId, ['id' => 'c10', 'name' => 'lifeos_notes', 'arguments' => ['action' => 'create', 'title' => 'Denied', 'body' => 'x']]);
    $denied = assistant_pending_resolve($db, $threadId, $config, $denyId, false);
    check(!$denied['ok'] && str_contains($denied['result'], 'declined'), 'a denied call is not executed');
    check(assistant_pending_list($db, $threadId) === [], 'a denied call leaves the queue');
    fails(fn () => assistant_pending_resolve($db, $threadId, $config, 999999, true), 'resolving a stale approval is refused');

    // The tool actually did not run for the denied call.
    $notes = assistant_run_tool('lifeos_notes', ['action' => 'list'], $db, $config);
    check(!str_contains($notes['result'], 'Denied'), 'denied work never reached the data');
} finally {
    if ($previous !== null) $queue = $previous;
}

// The provider-shaped completion is asserted directly against a stubbed transport.
$captured = [];
$transport = function (string $method, string $url, array $headers, ?string $body) use (&$captured) {
    $captured[] = ['url' => $url, 'body' => json_decode((string) $body, true)];
    return ['status' => 200, 'body' => json_encode(['choices' => [['message' => [
        'content' => '',
        'tool_calls' => [
            ['id' => 't1', 'type' => 'function', 'function' => ['name' => 'lifeos_notes', 'arguments' => '{"action":"list"}']],
            ['id' => 't2', 'type' => 'function', 'function' => ['name' => 'notion_search', 'arguments' => 'not-json']],
        ],
    ]]]])];
};
$completion = ai_chat_completion(['provider' => 'openai_compatible', 'model' => 'test', 'key' => 'sk', 'baseUrl' => 'http://127.0.0.1:9/v1'], [['role' => 'system', 'content' => 's'], ['role' => 'user', 'content' => 'u']], assistant_tool_schemas([]), $transport);
check(count($completion['tool_calls']) === 2, 'tool calls are parsed');
check($completion['tool_calls'][0]['arguments']['action'] === 'list', 'arguments are decoded');
check(isset($completion['tool_calls'][1]['arguments']['_malformed']), 'malformed arguments become a recoverable payload');
check($captured[0]['body']['tool_choice'] === 'auto', 'the request opts into tool calling');
check(count($captured[0]['body']['tools']) === count($definitions), 'every enabled tool is advertised');
check($captured[0]['body']['tools'][0]['type'] === 'function', 'tools use the function shape');

$textTransport = fn () => ['status' => 200, 'body' => json_encode(['choices' => [['message' => ['content' => '  hello  ']]]])];
$plain = ai_chat_completion(['provider' => 'openai_compatible', 'model' => 'test', 'key' => 'sk', 'baseUrl' => 'http://127.0.0.1:9/v1'], [['role' => 'user', 'content' => 'u']], [], $textTransport);
check($plain['text'] === 'hello' && $plain['tool_calls'] === [], 'plain answers are trimmed and carry no calls');

// Gemini rejects unknown JSON-Schema keys; the sanitiser must strip them.
$gemini = gemini_schema(['type' => 'object', '$schema' => 'x', 'additionalProperties' => false, 'properties' => ['a' => ['type' => 'string', '$schema' => 'y'], 'b' => ['type' => 'object', '$schema' => 'z']], 'required' => ['a']]);
check(!isset($gemini['$schema']) && !isset($gemini['additionalProperties']), 'gemini schema drops unknown keywords');
check(!isset($gemini['properties']['a']['$schema']), 'nested properties are sanitised');
check(isset($gemini['properties']['b']['properties']), 'nested objects keep an empty properties object');
check($gemini['required'] === ['a'], 'required survives');


// ------------------------------------------------- approval modes (all / smart / off)

$mode = fn (int $value) => ['confirm_mutations' => $value !== ASSISTANT_APPROVAL_OFF, 'approval_mode' => $value];
check(assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_ALL), 'lifeos_notes', ['action' => 'create']), 'ask-all holds a note');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'lifeos_notes', ['action' => 'create']), 'smart lets a note through');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'moneyline', ['action' => 'add']), 'smart lets a ledger entry through');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'lifeos_habits', ['action' => 'complete']), 'smart lets a habit through');
check(assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'lifeos_notes', ['action' => 'delete']), 'smart still holds a delete');
check(assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'lifeos_goals', ['action' => 'delete']), 'smart still holds a goal delete');
check(assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'notion_write', ['action' => 'add_row']), 'smart still holds a free-form Notion write');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'lifeos_overview', []), 'smart never holds a read');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_OFF), 'lifeos_notes', ['action' => 'delete']), 'off holds nothing');
check(assistant_call_needs_approval(['confirm_mutations' => true], 'lifeos_notes', ['action' => 'create']), 'a config without a mode asks for everything');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_ALL), 'moneyline', ['action' => 'balances']), 'ledger reads never prompt');

check(assistant_approval_from_body(['approval_mode' => 'smart'], ['confirm_mutations' => 0]) === ASSISTANT_APPROVAL_SMART, 'approval_mode smart is stored as 2');
check(assistant_approval_from_body(['approval_mode' => 'all'], []) === ASSISTANT_APPROVAL_ALL, 'approval_mode all is stored as 1');
check(assistant_approval_from_body(['approval_mode' => 'off'], []) === ASSISTANT_APPROVAL_OFF, 'approval_mode off is stored as 0');
check(assistant_approval_from_body(['confirm_mutations' => true], []) === ASSISTANT_APPROVAL_ALL, 'the legacy flag still means ask-all');
check(assistant_approval_from_body([], ['confirm_mutations' => 2]) === ASSISTANT_APPROVAL_SMART, 'an omitted mode keeps the saved one');
check(assistant_approval_from_body([], []) === ASSISTANT_APPROVAL_SMART, 'a fresh install starts in smart mode');
fails(fn () => assistant_approval_from_body(['approval_mode' => 'sometimes'], []), 'an unknown mode is refused', 'off, all or smart');

// ------------------------------------------------------------- main conversation

$main = assistant_main_thread($db);
check($main['title'] === ASSISTANT_MAIN_TITLE, 'the main conversation is created on demand');
check(assistant_main_thread($db)['id'] === $main['id'], 'the main conversation is reused, not duplicated');
assistant_create_thread($db, 'Side chat');
$listed = assistant_threads($db);
check($listed[0]['main'] === true && $listed[0]['id'] === $main['id'], 'main leads the thread list');
fails(fn () => assistant_delete_thread($db, $main['id']), 'the main conversation cannot be deleted', 'cannot be deleted');
check(assistant_is_main_title(' main ') && !assistant_is_main_title('Side chat'), 'the reserved title matches case-insensitively');

// A history window that starts on a tool result would be rejected by providers.
$historyThread = assistant_create_thread($db, 'window');
assistant_append($db, $historyThread, 'assistant', '', [['id' => 'h1', 'name' => 'lifeos_overview', 'arguments' => []]]);
assistant_append($db, $historyThread, 'tool', '{}', null, 'h1', 'lifeos_overview');
assistant_append($db, $historyThread, 'user', 'halo');
$wire = assistant_history_for_provider($db, $historyThread, 'sys');
check($wire[1]['role'] === 'user', 'the window never starts mid tool exchange');

$prompt = assistant_runtime_prompt(['system_prompt' => 'Base prompt.']);
check(str_starts_with($prompt, 'Base prompt.') && str_contains($prompt, 'Quick capture'), 'capture rules ride on every prompt');
check(preg_match('/it is \w+ \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC\)/', $prompt) === 1, 'the prompt carries the current date and timezone');

// ------------------------------------------------------------------ MoneyLine

$ledgerCalls = [];
$ledgerHttp = function (string $method, string $url, array $headers, ?string $body) use (&$ledgerCalls) {
    $ledgerCalls[] = ['method' => $method, 'url' => $url, 'body' => $body === null ? null : json_decode($body, true)];
    $today = api_today();
    $row = fn (string $id, string $name, float $amount, string $type, string $category, string $wallet, string $date) => ['id' => $id, 'url' => 'https://notion.so/' . $id, 'properties' => [
        'Name' => ['type' => 'title', 'title' => [['plain_text' => $name]]],
        'Amount' => ['type' => 'number', 'number' => $amount],
        'Type' => ['type' => 'select', 'select' => ['name' => $type]],
        'Category' => ['type' => 'select', 'select' => ['name' => $category]],
        'wallet' => ['type' => 'select', 'select' => ['name' => $wallet]],
        'Date' => ['type' => 'date', 'date' => ['start' => $date]],
    ]];
    if (str_contains($url, '/search')) return ['status' => 200, 'body' => json_encode(['results' => [['id' => 'ml-ds', 'object' => 'data_source', 'title' => [['plain_text' => 'MoneyLine']]]]])];
    if (str_contains($url, '/data_sources/ml-ds/query')) {
        return ['status' => 200, 'body' => json_encode(['results' => [
            $row('11111111111111111111111111111111', 'Kopi', -20000, 'Pengeluaran', 'Makan', 'Jago', $today),
            $row('22222222222222222222222222222222', 'Gaji', 100000, 'Pemasukan', 'Lainnya', 'Jago', $today),
            $row('33333333333333333333333333333333', 'Parkir', -5000, 'Pengeluaran', 'Transport', 'Cash', '2020-01-01'),
            $row('44444444444444444444444444444444', 'Transfer dari Cash', 5000, 'Pemasukan', 'Transfer', 'Dana', $today),
        ], 'has_more' => false])];
    }
    if (str_ends_with($url, '/data_sources/ml-ds')) {
        $options = fn (array $names) => ['select' => ['options' => array_map(fn ($name) => ['name' => $name], $names)]];
        return ['status' => 200, 'body' => json_encode(['properties' => ['wallet' => $options(['BCA', 'OVO', 'SeaBank', 'Dana', 'Cash', 'Jago']), 'Category' => $options(['Makan', 'Transport'])]])];
    }
    if ($method === 'GET' && str_contains($url, '/pages/')) return ['status' => 200, 'body' => json_encode($row('11111111111111111111111111111111', 'Kopi', -20000, 'Pengeluaran', 'Makan', 'Jago', $today))];
    if (str_contains($url, '/pages')) return ['status' => 200, 'body' => json_encode(['id' => 'p1', 'url' => 'https://notion.so/p1', 'properties' => []])];
    return ['status' => 200, 'body' => '{}'];
};
$ledgerConfig = ['notion_token' => 'ntn_test', 'notion_version' => '2025-09-03', 'notion_http' => $ledgerHttp] + $config;
$added = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 20000, 'name' => 'beli kopken', 'category' => 'Makan', 'wallet' => 'Jago', 'date' => '2026-10-30'], $db, $ledgerConfig);
check($added['ok'], 'a ledger entry is written (' . $added['result'] . ')');
$create = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages')))[0]['body'];
check($create['parent'] === ['type' => 'data_source_id', 'data_source_id' => 'ml-ds'], 'the entry lands in the MoneyLine data source');
check((float) $create['properties']['Amount']['number'] === -20000.0, 'an expense is stored negative');
check($create['properties']['Type']['select']['name'] === 'Pengeluaran', 'the type defaults to an expense');
check($create['properties']['Name']['title'][0]['text']['content'] === 'Beli kopken', 'the name is capitalised');
check($create['properties']['wallet']['select']['name'] === 'Jago' && $create['properties']['Category']['select']['name'] === 'Makan', 'wallet and category are set');
check($create['properties']['Date']['date']['start'] === '2026-10-30', 'the date is kept');

$income = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 150000, 'name' => 'Gaji', 'type' => 'Pemasukan'], $db, $ledgerConfig);
$createIncome = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages')))[1]['body'];
check($income['ok'] && (float) $createIncome['properties']['Amount']['number'] === 150000.0, 'income is stored positive');
check(!isset($createIncome['properties']['wallet']) && !isset($createIncome['properties']['Category']), 'an unnamed wallet and category are left empty for income');
check($createIncome['properties']['Date']['date']['start'] === api_today(), 'the date defaults to today');
$noCategory = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 1000, 'name' => 'Parkir'], $db, $ledgerConfig);
check($noCategory['ok'], 'an expense without a category is accepted');
$createDefault = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages')))[2]['body'];
check($createDefault['properties']['Category']['select']['name'] === 'Lainnya', 'an expense defaults to Lainnya');

$small = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 20, 'name' => 'kopi'], $db, $ledgerConfig);
check(!$small['ok'] && str_contains($small['result'], 'full rupiah'), 'a bare 20 is refused so thousands cannot be lost');
$bad = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 5000, 'name' => 'x', 'type' => 'Refund'], $db, $ledgerConfig);
check(!$bad['ok'] && str_contains($bad['result'], 'Pengeluaran'), 'an unknown type is refused');
$balances = assistant_run_tool('moneyline', ['action' => 'balances'], $db, $ledgerConfig);
$decoded = json_decode($balances['result'], true);
check($balances['ok'] && (float) $decoded['wallets']['Jago'] === 80000.0 && (float) $decoded['wallets']['Cash'] === -5000.0 && (float) $decoded['wallets']['Dana'] === 5000.0 && (float) $decoded['total'] === 80000.0, 'balances sum signed amounts per wallet');
$ledgerCalls = [];
$recent = assistant_run_tool('moneyline', ['action' => 'recent', 'limit' => 5], $db, $ledgerConfig);
check($recent['ok'], 'recent entries are read');
$recentQuery = array_values(array_filter($ledgerCalls, fn ($call) => str_contains($call['url'], '/query') && isset($call['body']['sorts'])))[0]['body'];
check($recentQuery['sorts'][0]['direction'] === 'descending' && $recentQuery['page_size'] === 5, 'recent asks for newest first');


// ------------------------------------------------------- Typesafe AI preflight

check(preflight_parse_rupiah('20') === 20000, 'a bare 20 is twenty thousand');
check(preflight_parse_rupiah('7,5') === 7500, '7,5 is a decimal of thousands');
check(preflight_parse_rupiah('250', 'rb') === 250000, 'rb means thousand');
check(preflight_parse_rupiah('1,2', 'jt') === 1200000, 'jt means million');
check(preflight_parse_rupiah('1.500.000') === 1500000, 'dots are thousands separators');
check(preflight_parse_rupiah('25k') === 25000, 'a trailing k is understood');
check(preflight_parse_rupiah('abc') === 0, 'junk is zero');
$entry = preflight_parse_entry('20 beli kopken jago');
check($entry === ['amount' => 20000, 'wallet' => 'Jago', 'income' => false, 'name' => 'kopken'], 'the shorthand is split into amount, wallet and description (' . json_encode($entry) . ')');
$income = preflight_parse_entry('gaji 1,5jt bca');
check($income['income'] === true && $income['amount'] === 1500000 && $income['wallet'] === 'BCA', 'income is recognised');
check(preflight_parse_entry('apa kabar') === null, 'no amount means no entry');
check(preflight_category_guess('beli kopken') === 'Makan' && preflight_category_guess('parkir') === 'Transport', 'the fallback guesses a category');

$jev = function (array $answers, ?string $fail = null) use (&$jevCalls) {
    return function (string $method, string $url, array $headers, ?string $body) use ($answers, $fail, &$jevCalls) {
        $jevCalls[] = ['url' => $url, 'headers' => $headers, 'body' => json_decode((string) $body, true)];
        if ($fail !== null) return ['status' => 401, 'body' => json_encode(['error' => ['message' => $fail]])];
        return ['status' => 200, 'body' => json_encode(['model' => 'jev-1', 'answers' => $answers, 'usage' => ['input_tokens' => 1, 'output_tokens' => 1]])];
    };
};
$confident = [
    'intent' => ['type' => 'choice', 'choice' => 'record_expense', 'confidence' => 0.93, 'probabilities' => ['record_expense' => 0.93]],
    'transaction_happened' => ['type' => 'noul', 'noul' => 0.91],
    'category' => ['type' => 'choice', 'choice' => 'Makan', 'confidence' => 0.88],
    'risk' => ['type' => 'score', 'score' => 1.0, 'confidence' => 0.9],
];
$jevCalls = [];
$base = ['typesafe_key' => 'ts-secret', 'confirm_mutations' => true, 'approval_mode' => ASSISTANT_APPROVAL_SMART];
$direct = $base + ['typesafe_http' => $jev($confident)] + $ledgerConfig;
$ledgerCalls = [];
$mainThread = assistant_main_thread($db)['id'];
assistant_append($db, $mainThread, 'user', '20 beli kopken jago');
$outcome = assistant_preflight($db, $mainThread, $direct, '20 beli kopken jago');
check($outcome['turn'] !== null && $outcome['turn']['status'] === 'done', 'a confident ledger entry is handled without a model');
check($outcome['turn']['reply'] === 'Tersimpan: Kopken Rp20.000 (Pengeluaran, Makan, wallet Jago).', 'the reply confirms what was saved (' . $outcome['turn']['reply'] . ')');
check($outcome['turn']['steps'][0]['via'] === 'typesafe', 'the step records that Typesafe handled it');
$lastSource = function (int $thread) use ($db): ?string { $messages = array_values(array_filter(assistant_messages($db, $thread), fn ($m) => $m['role'] === 'assistant')); return $messages === [] ? null : ($messages[count($messages) - 1]['source'] ?? null); };
check($lastSource($mainThread) === 'jev', 'a ledger entry Jev wrote is labelled jev');
$jevRequest = $jevCalls[0];
check($jevRequest['url'] === 'https://api.typesafe.ai/v1/systemone' && in_array('Authorization: Bearer ts-secret', $jevRequest['headers'], true), 'the request goes to the Typesafe endpoint with the bearer key');
check($jevRequest['body']['model'] === 'jev-latest' && $jevRequest['body']['state']['message'] === '20 beli kopken jago', 'the request carries the model and the message');
check(isset($jevRequest['body']['questions']['intent'], $jevRequest['body']['questions']['risk']), 'the request asks the typed questions');
$written = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages')));
check(count($written) === 1 && (float) $written[0]['body']['properties']['Amount']['number'] === -20000.0, 'the entry reached the ledger as a negative amount');
check($written[0]['body']['properties']['wallet']['select']['name'] === 'Jago' && $written[0]['body']['properties']['Category']['select']['name'] === 'Makan', 'wallet and Typesafe’s category are used');
$lastMessage = assistant_messages($db, $mainThread);
check(end($lastMessage)['role'] === 'assistant' && str_starts_with(end($lastMessage)['content'], 'Tersimpan'), 'the answer is recorded in the conversation');

$unsure = $confident;
$unsure['intent']['confidence'] = 0.55;
$ledgerCalls = [];
$outcome = assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($unsure)] + $ledgerConfig, '20 beli kopken jago');
check($outcome['turn'] === null && str_contains($outcome['hint'], 'intent=record_expense; confidence=0.55'), 'an unsure reading goes to the model with a hint');
check($ledgerCalls === [], 'nothing is written when Jev is unsure');
$risky = $confident;
$risky['risk']['score'] = 2.0;
check(assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($risky)] + $ledgerConfig, '20 beli kopken jago')['turn'] === null, 'a risky reading is never shortcut');
$planned = $confident;
$planned['transaction_happened']['noul'] = 0.2;
check(assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($planned)] + $ledgerConfig, '20 beli kopken jago')['turn'] === null, 'a plan, not a transaction, is not shortcut');
$other = $confident;
$other['intent']['choice'] = 'manage_debt';
check(assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($other)] + $ledgerConfig, 'andi utang gw 50rb')['turn'] === null, 'intents Jev cannot finish alone go to the model');
check(assistant_preflight($db, $mainThread, $direct, '20 beli kopken')['turn'] === null, 'a missing wallet goes to the model so it can ask');
check(assistant_preflight($db, $mainThread, ['approval_mode' => ASSISTANT_APPROVAL_ALL] + $direct, '20 beli kopken jago')['turn'] === null, 'ask-before-everything keeps the ledger write behind approval');
check(assistant_preflight($db, $mainThread, ['typesafe_key' => ''] + $direct, '20 beli kopken jago') === ['turn' => null, 'hint' => ''], 'no key means no preflight');
check(assistant_preflight($db, $mainThread, ['typesafe_http' => $jev([], 'bad key')] + $direct, '20 beli kopken jago') === ['turn' => null, 'hint' => ''], 'a Typesafe failure falls back to the model');
fails(fn () => typesafe_ask('ts-secret', ['message' => 'x'], [], $jev([], 'invalid ts-secret')), 'a rejected key is reported', 'rejected the API key');
$hinted = assistant_runtime_prompt(['system_prompt' => 'Base.', 'preflight_hint' => '[hint here]']);
check(str_contains($hinted, '[hint here]'), 'the hint reaches the model prompt');

// The key is stored sealed and never shown back.
$saved = assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'm', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => 'sk-x', 'typesafe_key' => 'ts-live-key', 'system_prompt' => '', 'enabled_tools' => []]);
check($saved['hasTypesafeKey'] === true && !str_contains(json_encode($saved), 'ts-live-key'), 'the Typesafe key is saved and never returned');
check(str_starts_with((string) assistant_settings($db)['typesafe_secret'], 'v1:'), 'the Typesafe key is sealed at rest');
check(assistant_config($db)['typesafe_key'] === 'ts-live-key', 'the Typesafe key decrypts for use');
assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'm', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => '', 'system_prompt' => '', 'enabled_tools' => []]);
check(assistant_config($db)['typesafe_key'] === 'ts-live-key', 'a blank key keeps the saved Typesafe key');
assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'm', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => '', 'clear_typesafe_key' => true, 'system_prompt' => '', 'enabled_tools' => []]);
check(assistant_config($db)['typesafe_key'] === '' && assistant_settings_view($db)['hasTypesafeKey'] === false, 'the Typesafe key can be cleared');


// --------------------------------------------- ledger parity with the WhatsApp flow

$pageWrites = function () use (&$ledgerCalls) { return array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages'))); };
$ledgerCalls = [];
$query = json_decode(assistant_run_tool('moneyline', ['action' => 'query', 'period' => 'month'], $db, $ledgerConfig)['result'], true);
check((float) $query['expense_total'] === 20000.0 && (float) $query['income_total'] === 100000.0, 'a month query totals real spending and income, leaving transfers out');
check($query['expense_by_category'] === ['Makan' => 20000] || (float) $query['expense_by_category']['Makan'] === 20000.0, 'a query breaks spending down by category');
check($query['largest_expenses'][0]['name'] === 'Kopi', 'a query lists the biggest items');
$all = json_decode(assistant_run_tool('moneyline', ['action' => 'query', 'period' => 'all'], $db, $ledgerConfig)['result'], true);
check((float) $all['expense_total'] === 25000.0, 'period all includes old rows');
$cashOnly = json_decode(assistant_run_tool('moneyline', ['action' => 'query', 'period' => 'all', 'wallet' => 'tunai'], $db, $ledgerConfig)['result'], true);
check((float) $cashOnly['expense_total'] === 5000.0, 'a wallet alias filters a query');
$makan = json_decode(assistant_run_tool('moneyline', ['action' => 'query', 'period' => 'all', 'category' => 'makan'], $db, $ledgerConfig)['result'], true);
check((float) $makan['expense_total'] === 20000.0, 'a category filters a query');
check(!assistant_run_tool('moneyline', ['action' => 'query', 'period' => 'someday'], $db, $ledgerConfig)['ok'], 'an unknown period is refused');

// Read-only questions Jev recognises are answered from the ledger with no model.
$jevRead = fn (string $intent) => ['intent' => ['type' => 'choice', 'choice' => $intent, 'confidence' => 0.93], 'transaction_happened' => ['type' => 'noul', 'noul' => 0.05], 'category' => ['type' => 'choice', 'choice' => 'Lainnya', 'confidence' => 0.4], 'risk' => ['type' => 'score', 'score' => 0.0, 'confidence' => 0.9]];
$askJev = fn (string $intent, string $text, array $extra = []) => assistant_preflight($db, $mainThread, $extra + ['typesafe_key' => 'ts-secret', 'confirm_mutations' => true, 'approval_mode' => ASSISTANT_APPROVAL_ALL, 'typesafe_http' => $jev($jevRead($intent))] + $ledgerConfig, $text);
$balanceTurn = $askJev('check_balance', 'duit gue masih berapa di semua dompet');
check($balanceTurn['turn'] !== null && str_starts_with($balanceTurn['turn']['reply'], 'Saldo tercatat') && $lastSource($mainThread) === 'jev', 'a balance question Jev recognises is answered by Jev alone, even in Everything mode');
$spendTurn = $askJev('query_expense', 'bulan ini gue udah keluar berapa');
check($spendTurn['turn'] !== null && str_starts_with($spendTurn['turn']['reply'], 'Pengeluaran bulan ini: Rp20.000 (1 transaksi)') && $lastSource($mainThread) === 'jev', 'a spending question with a known period is answered by Jev alone (' . ($spendTurn['turn']['reply'] ?? 'null') . ')');
check($askJev('query_expense', 'pengeluaran gue lagi boros ga')['turn'] === null, 'a spending question with no period goes to the model');
check($askJev('query_expense', 'pengeluaran terbesar bulan ini')['turn'] === null, 'a judgement question goes to the model');
$walletSpend = $askJev('query_expense', 'pengeluaran bulan ini di tunai');
check($walletSpend['turn'] !== null && str_starts_with($walletSpend['turn']['reply'], 'Pengeluaran di Cash bulan ini'), 'a wallet-specific spending question is answered by Jev (' . ($walletSpend['turn']['reply'] ?? 'null') . ')');
$catSpend = $askJev('query_expense', 'bulan ini abis berapa buat makan');
check($catSpend['turn'] !== null && str_starts_with($catSpend['turn']['reply'], 'Pengeluaran makan bulan ini'), 'a category spending question is answered by Jev (' . ($catSpend['turn']['reply'] ?? 'null') . ')');
$detail = $askJev('query_expense', 'rincian pengeluaran bulan ini');
check($detail['turn'] !== null && str_contains($detail['turn']['reply'], '- Kopi'), 'a detail request lists the items (' . ($detail['turn']['reply'] ?? 'null') . ')');
check(preflight_spending_period('kemarin') === ['yesterday', 'kemarin'] && preflight_spending_period('minggu lalu') === ['last_week', 'minggu lalu'] && preflight_spending_period('tahun ini') === ['year', 'tahun ini'], 'spending periods are read from plain Indonesian');

[$from, $to] = ledger_period('2026-02');
check($from === '2026-02-01' && $to === '2026-02-28', 'a YYYY-MM period spans that month');
[$from, $to] = ledger_period('last_week');
check($from < $to && (new DateTimeImmutable($from))->format('N') === '1' && (new DateTimeImmutable($to))->format('N') === '7', 'last week runs Monday to Sunday');

$ledgerCalls = [];
$transfer = assistant_run_tool('moneyline', ['action' => 'transfer', 'from_wallet' => 'bca', 'to_wallet' => 'Dana', 'amount' => 100000, 'admin_fee' => 2500], $db, $ledgerConfig);
check($transfer['ok'], 'a transfer is written (' . $transfer['result'] . ')');
$writes = array_column($pageWrites(), 'body');
check(count($writes) === 3, 'a transfer with a fee writes three rows');
check($writes[0]['properties']['Name']['title'][0]['text']['content'] === 'Transfer ke Dana' && (float) $writes[0]['properties']['Amount']['number'] === -100000.0 && $writes[0]['properties']['wallet']['select']['name'] === 'BCA' && $writes[0]['properties']['Category']['select']['name'] === 'Transfer', 'the out row leaves the source wallet');
check($writes[1]['properties']['Name']['title'][0]['text']['content'] === 'Transfer dari BCA' && (float) $writes[1]['properties']['Amount']['number'] === 100000.0 && $writes[1]['properties']['wallet']['select']['name'] === 'Dana', 'the in row reaches the destination wallet');
check($writes[2]['properties']['Name']['title'][0]['text']['content'] === 'Biaya admin transfer' && (float) $writes[2]['properties']['Amount']['number'] === -2500.0 && $writes[2]['properties']['Category']['select']['name'] === 'Tagihan', 'the admin fee is an expense on the source wallet');
check(!assistant_run_tool('moneyline', ['action' => 'transfer', 'from_wallet' => 'bca', 'to_wallet' => 'BCA', 'amount' => 5000], $db, $ledgerConfig)['ok'], 'a transfer to the same wallet is refused');
$gopay = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 5000, 'name' => 'x', 'wallet' => 'gopay'], $db, $ledgerConfig);
check(!$gopay['ok'] && str_contains($gopay['result'], 'BCA, OVO, SeaBank, Dana, Cash, Jago'), 'an unknown wallet is refused with the valid list');
$reserved = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => 5000, 'name' => 'x', 'category' => 'Transfer', 'wallet' => 'Cash'], $db, $ledgerConfig);
check(!$reserved['ok'] && str_contains($reserved['result'], 'reserved'), 'add cannot use the Transfer category');

$ledgerCalls = [];
$fix = assistant_run_tool('moneyline', ['action' => 'reconcile', 'wallet' => 'jago', 'real_amount' => 980], $db, $ledgerConfig);
$fixed = json_decode($fix['result'], true);
check($fix['ok'] && (float) $fixed['real'] === 980000.0 && (float) $fixed['recorded'] === 80000.0 && (float) $fixed['adjustment'] === 900000.0, 'a short real balance means thousands and the difference is computed (' . $fix['result'] . ')');
$adjust = $pageWrites()[0]['body']['properties'];
check($adjust['Category']['select']['name'] === 'Penyesuaian' && $adjust['Type']['select']['name'] === 'Pemasukan' && (float) $adjust['Amount']['number'] === 900000.0 && $adjust['Name']['title'][0]['text']['content'] === 'Penyesuaian saldo Jago', 'reconcile writes one Penyesuaian row for the difference');
$ledgerCalls = [];
$down = assistant_run_tool('moneyline', ['action' => 'reconcile', 'wallet' => 'Jago', 'real_amount' => 50000], $db, $ledgerConfig);
$adjustDown = $pageWrites()[0]['body']['properties'];
check($down['ok'] && $adjustDown['Type']['select']['name'] === 'Pengeluaran' && (float) $adjustDown['Amount']['number'] === -30000.0, 'a lower real balance writes a negative adjustment');
$ledgerCalls = [];
$same = json_decode(assistant_run_tool('moneyline', ['action' => 'reconcile', 'wallet' => 'Dana', 'real_amount' => 5], $db, $ledgerConfig)['result'], true);
check($same['saved'] === false && $pageWrites() === [], 'a matching balance writes nothing');

$ledgerCalls = [];
$edit = assistant_run_tool('moneyline', ['action' => 'update', 'id' => '11111111111111111111111111111111', 'amount' => 35000, 'wallet' => 'bca'], $db, $ledgerConfig);
$patch = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'PATCH'))[0]['body']['properties'];
check($edit['ok'] && (float) $patch['Amount']['number'] === -35000.0 && $patch['wallet']['select']['name'] === 'BCA', 'update keeps the original direction and resolves the wallet');
check(!assistant_run_tool('moneyline', ['action' => 'update', 'id' => 'not-an-id', 'amount' => 5000], $db, $ledgerConfig)['ok'], 'update needs a real id');
check(!assistant_run_tool('moneyline', ['action' => 'update', 'id' => '11111111111111111111111111111111'], $db, $ledgerConfig)['ok'], 'update needs something to change');
$ledgerCalls = [];
$gone = assistant_run_tool('moneyline', ['action' => 'cancel', 'id' => '11111111111111111111111111111111'], $db, $ledgerConfig);
$trash = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'PATCH'))[0]['body'];
check($gone['ok'] && $trash === ['in_trash' => true], 'cancel trashes the row, where it can be restored');
$found = json_decode(assistant_run_tool('moneyline', ['action' => 'recent', 'query' => 'kop'], $db, $ledgerConfig)['result'], true);
check(count($found) === 1 && $found[0]['id'] === '11111111111111111111111111111111', 'recent can search by name and returns ids');

check(assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'moneyline', ['action' => 'cancel']), 'smart still holds a cancel');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'moneyline', ['action' => 'transfer']), 'smart lets a transfer through');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_SMART), 'moneyline', ['action' => 'query']), 'a spending question never prompts');

// Shortcuts that need no model and no Typesafe call.
$mainThread = assistant_main_thread($db)['id'];
$ledgerCalls = [];
$noJev = $ledgerConfig + ['approval_mode' => ASSISTANT_APPROVAL_SMART, 'confirm_mutations' => true, 'typesafe_key' => ''];
$alias = assistant_preflight($db, $mainThread, $noJev, 'Parkir');
check($alias['turn']['reply'] === 'Tersimpan: Parkir Rp2.000 (Pengeluaran, Transport, wallet Cash).', 'the parkir alias is saved without Typesafe');
check(count($pageWrites()) === 1 && (float) $pageWrites()[0]['body']['properties']['Amount']['number'] === -2000.0, 'the alias writes one row');
$ledgerCalls = [];
$aliasAsk = assistant_preflight($db, $mainThread, ['approval_mode' => ASSISTANT_APPROVAL_ALL] + $noJev, 'parkir');
check($aliasAsk['turn'] === null && $pageWrites() === [], 'the alias waits for approval in ask-everything mode');
$balanceAll = assistant_preflight($db, $mainThread, $noJev, 'saldo gw berapa?');
check(str_starts_with($balanceAll['turn']['reply'], "Saldo tercatat:\n- Cash: -Rp5.000\n- Dana: Rp5.000\n- Jago: Rp80.000") && str_ends_with($balanceAll['turn']['reply'], 'Total: Rp80.000'), 'a balance question lists every wallet (' . $balanceAll['turn']['reply'] . ')');
$balanceOne = assistant_preflight($db, $mainThread, $noJev, 'cek saldo jago');
check($balanceOne['turn']['reply'] === 'Saldo Jago: Rp80.000', 'a balance question can name one wallet');
check(assistant_preflight($db, $mainThread, $noJev, 'benerin saldo jago 980')['turn'] === null, 'a correction is not a balance question');
check(preflight_is_balance_query('saldo') && !preflight_is_balance_query('koreksi saldo cash') && !preflight_is_balance_query('beli kopi'), 'balance detection');
check(assistant_preflight($db, $mainThread, ['approval_mode' => ASSISTANT_APPROVAL_ALL] + $noJev, 'saldo')['turn'] !== null, 'reading a balance never needs approval');


// ============================================ debts, bills, packages, schedule, WhatsApp

// One scripted Notion that knows both data sources the new tools write to.
$opsCalls = [];
$opsFailWrites = false;
$opsPageCounter = 0;
$opsHttp = function (string $method, string $url, array $headers, ?string $body) use (&$opsCalls, &$opsFailWrites, &$opsPageCounter) {
    $payload = $body === null ? null : json_decode($body, true);
    $opsCalls[] = ['method' => $method, 'url' => $url, 'body' => $payload];
    if (str_contains($url, '/search')) {
        $task = ($payload['query'] ?? '') === 'Task Database';
        return ['status' => 200, 'body' => json_encode(['results' => [['id' => $task ? 'task-ds' : 'ml-ds', 'object' => 'data_source', 'title' => [['plain_text' => $task ? 'Task Database' : 'MoneyLine']]]]])];
    }
    if ($method === 'GET' && str_ends_with($url, '/data_sources/ml-ds')) {
        $options = fn (array $names) => ['select' => ['options' => array_map(fn ($name) => ['name' => $name], $names)]];
        return ['status' => 200, 'body' => json_encode(['properties' => ['wallet' => $options(['BCA', 'OVO', 'SeaBank', 'Dana', 'Cash', 'Jago']), 'Category' => $options(['Makan', 'Tagihan', 'Lainnya'])]])];
    }
    if ($method === 'POST' && str_ends_with($url, '/data_sources/task-ds/query')) {
        $page = fn (string $id, string $title, array $date) => ['id' => $id, 'properties' => ['Name' => ['type' => 'title', 'title' => [['plain_text' => $title]]], 'Date' => ['type' => 'date', 'date' => $date]]];
        return ['status' => 200, 'body' => json_encode(['results' => [
            $page('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Meeting tim', ['start' => '2026-10-31T10:00:00.000+00:00', 'end' => '2026-10-31T11:30:00.000+00:00']),
            $page('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'Beli token listrik', ['start' => '2026-10-31', 'end' => null]),
        ]])];
    }
    if ($method === 'POST' && str_ends_with($url, '/pages')) {
        if ($opsFailWrites) return ['status' => 500, 'body' => json_encode(['message' => 'boom'])];
        return ['status' => 200, 'body' => json_encode(['id' => str_pad(dechex(++$opsPageCounter), 32, '0', STR_PAD_LEFT), 'url' => 'https://notion.so/x', 'properties' => []])];
    }
    if ($method === 'PATCH') return ['status' => 200, 'body' => json_encode(['id' => 'x', 'url' => 'https://notion.so/x'])];
    return ['status' => 200, 'body' => '{}'];
};
$wahaCalls = [];
$wahaStatus = 201;
$wahaHttp = function (string $method, string $url, array $headers, ?string $body) use (&$wahaCalls, &$wahaStatus) {
    $wahaCalls[] = ['method' => $method, 'url' => $url, 'headers' => $headers, 'body' => json_decode((string) $body, true)];
    return ['status' => $wahaStatus, 'body' => json_encode($wahaStatus < 300 ? ['id' => 'm1'] : ['message' => 'bad key waha-secret-key'])];
};
$bbCalls = [];
$bbHttp = function (string $method, string $url, array $headers, ?string $body) use (&$bbCalls) {
    parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
    $bbCalls[] = $query;
    return match ($query['awb'] ?? '') {
        'JX123' => ['status' => 200, 'body' => json_encode(['status' => 200, 'data' => ['summary' => ['status' => 'ON PROCESS', 'desc' => 'Paket di gudang'], 'history' => [
            ['date' => '2026-10-29 08:00:00', 'desc' => 'Diterima di gudang Jakarta', 'location' => 'Jakarta'],
            ['date' => '2026-10-30 09:15:00', 'desc' => 'Dikirim ke Bandung', 'location' => 'Jakarta'],
        ]]])],
        'DELIV1' => ['status' => 200, 'body' => json_encode(['status' => 200, 'data' => ['summary' => ['status' => 'DELIVERED', 'desc' => 'Paket diterima'], 'history' => [['date' => '2026-10-30 10:00:00', 'desc' => 'DITERIMA OLEH: BUDI', 'location' => 'Bandung']]]])],
        default => ['status' => 400, 'body' => json_encode(['status' => 400, 'message' => 'Data not found'])],
    };
};
$opsConfig = [
    'notion_token' => 'ntn_test', 'notion_version' => '2025-09-03', 'notion_http' => $opsHttp,
    'waha_url' => 'http://127.0.0.1:3000', 'waha_session' => 'default', 'waha_key' => 'waha-secret-key', 'waha_owner' => '081200000001', 'waha_http' => $wahaHttp,
    'binderbyte_key' => 'bb-secret-key', 'binderbyte_http' => $bbHttp,
] + $config;
$created = function () use (&$opsCalls) {
    return array_values(array_map(fn ($call) => $call['body'], array_filter($opsCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages'))));
};
$row = fn (array $body) => ['name' => $body['properties']['Name']['title'][0]['text']['content'], 'amount' => (float) $body['properties']['Amount']['number'], 'type' => $body['properties']['Type']['select']['name'], 'wallet' => $body['properties']['wallet']['select']['name'] ?? null];
$debt = fn (array $input, ?array $cfg = null) => assistant_run_tool('debts', $input, $db, $cfg ?? $opsConfig);
$decode = fn (array $result) => json_decode($result['result'], true);

// --- the schema ships on both migration paths
$schemaSource = (string) file_get_contents(dirname(__DIR__) . '/lib/schema.php');
check(str_contains($schemaSource, 'const LIFE_OS_SCHEMA_VERSION = 11;') && str_contains($schemaSource, "7 => 'life_os_schema_ops'") && str_contains($schemaSource, "8 => 'life_os_schema_source'") && str_contains($schemaSource, "9 => 'life_os_schema_habit_notion'") && str_contains($schemaSource, "10 => 'life_os_schema_habit_notion_state'") && str_contains($schemaSource, "11 => 'life_os_schema_habit_repeat'"), 'migrations 7 to 11 are registered');
foreach (['assistant_debts', 'assistant_recurring', 'assistant_packages'] as $table) {
    check(substr_count($schemaSource, 'CREATE TABLE IF NOT EXISTS ' . $table) === 2, $table . ' exists on the Postgres path and the MySQL migration');
}
foreach (['waha_url', 'waha_session', 'waha_secret', 'waha_owner', 'binderbyte_secret'] as $column) {
    check(str_contains($schemaSource, 'ADD COLUMN IF NOT EXISTS ' . $column) && str_contains($schemaSource, "'" . $column . "' =>"), $column . ' is added on both paths');
}

// --- debts: someone owes the user
$ledgerBefore = count($created());
$add = $debt(['action' => 'add', 'person' => 'Andi', 'direction' => 'owed_to_me', 'amount' => 100000, 'wallet' => 'bca']);
check($add['ok'] && $decode($add)['saved'] === true && $decode($add)['balance_moved'] === true, 'a debt owed to the user is recorded (' . $add['result'] . ')');
$written = $created();
check(count($written) === $ledgerBefore + 1, 'covering someone writes one ledger row');
$ledgerRow = $row($written[$ledgerBefore]);
check($ledgerRow === ['name' => 'Talangin Andi', 'amount' => -100000.0, 'type' => 'Pengeluaran', 'wallet' => 'BCA'], 'the money leaves the wallet (' . json_encode($ledgerRow) . ')');
check($written[$ledgerBefore]['properties']['Category']['select']['name'] === 'Lainnya', 'the ledger row uses the Lainnya category');
check((int) $db->query("SELECT amount FROM assistant_debts WHERE person_key = 'andi'")->fetchColumn() === 100000, 'the open amount is stored');
$again = $debt(['action' => 'add', 'person' => 'Andi', 'direction' => 'owed_to_me', 'amount' => 100000, 'wallet' => 'BCA']);
check($again['ok'] && $decode($again)['duplicate'] === true && count($created()) === $ledgerBefore + 1, 'the same debt twice in a row is not recorded or charged twice');
check(!$debt(['action' => 'add', 'person' => 'Budi', 'direction' => 'owed_to_me', 'amount' => 50000])['ok'], 'lending needs a wallet');
check(!$debt(['action' => 'add', 'person' => 'Budi', 'direction' => 'owed_to_me', 'amount' => 50000, 'wallet' => 'gopay'])['ok'], 'an unknown wallet is refused');
check(!$debt(['action' => 'add', 'person' => 'Budi', 'amount' => 50000, 'wallet' => 'BCA'])['ok'], 'a direction is required');
check(!$debt(['action' => 'add', 'direction' => 'owed_to_me', 'amount' => 50000, 'wallet' => 'BCA'])['ok'], 'a person is required');
check(count($created()) === $ledgerBefore + 1, 'a refused debt writes nothing');
$small = $debt(['action' => 'add', 'person' => 'Citra', 'direction' => 'owed_to_me', 'amount' => 75, 'wallet' => 'Cash']);
check($small['ok'] && (float) $row($created()[$ledgerBefore + 1])['amount'] === -75000.0, 'a bare 75 owed is seventy-five thousand, as in the bot');

// --- debts: the user borrowed money, and the user bought on credit
$borrow = $debt(['action' => 'add', 'person' => 'Dewi', 'direction' => 'i_owe', 'amount' => 500000, 'wallet' => 'Dana', 'note' => 'ignored?']);
$borrowRow = $row($created()[$ledgerBefore + 2]);
check($borrow['ok'] && $borrowRow === ['name' => 'Pinjam dari Dewi', 'amount' => 500000.0, 'type' => 'Pemasukan', 'wallet' => 'Dana'], 'borrowed money arrives in the wallet (' . json_encode($borrowRow) . ')');
$callsBefore = count($opsCalls);
$goods = $debt(['action' => 'add', 'person' => 'Shopee', 'direction' => 'i_owe_goods', 'amount' => 300, 'note' => 'beli sepatu']);
check($goods['ok'] && $decode($goods)['balance_moved'] === false && $decode($goods)['amount'] === 300000, 'an unpaid purchase is recorded without a wallet (' . $goods['result'] . ')');
check(count($opsCalls) === $callsBefore, 'an unpaid purchase never touches Notion, so the balance cannot move');
$goodsOffline = assistant_run_tool('debts', ['action' => 'add', 'person' => 'Dian', 'direction' => 'i_owe_goods', 'amount' => 1500000, 'note' => 'bayar kos'], $db, $config);
check($goodsOffline['ok'], 'an unpaid purchase works even without Notion connected');
check($db->query("SELECT note FROM assistant_debts WHERE person_key = 'dian'")->fetchColumn() === 'bayar kos', 'the goods are kept in the note');
check($db->query("SELECT note FROM assistant_debts WHERE person_key = 'andi'")->fetchColumn() === '', 'the note stays empty when someone owes the user');

// --- list
$list = $decode($debt(['action' => 'list']));
check(count($list['owed_to_me']) === 2 && count($list['i_owe']) === 3, 'list separates what is owed to the user from what the user owes');
check($list['owed_to_me_total'] === 175000 && $list['i_owe_total'] === 2300000, 'list totals the open amounts');
check($decode($debt(['action' => 'list', 'person' => 'dewi']))['i_owe_total'] === 500000, 'list can narrow to one person, in any casing');

// --- paying: partial, then the rest
$before = count($created());
$partial = $decode($debt(['action' => 'paid', 'person' => 'andi', 'amount' => 40, 'wallet' => 'Jago']));
check($partial['paid'] === 40000 && $partial['remaining'] === 60000 && $partial['settled'] === false, 'a partial payment leaves the rest open (' . json_encode($partial) . ')');
check($row($created()[$before]) === ['name' => 'Pelunasan utang Andi', 'amount' => 40000.0, 'type' => 'Pemasukan', 'wallet' => 'Jago'], 'money from a debtor comes in');
check((int) $db->query("SELECT amount FROM assistant_debts WHERE person_key = 'andi'")->fetchColumn() === 60000, 'the open amount shrinks');
check(!$debt(['action' => 'paid', 'person' => 'andi', 'amount' => 10000])['ok'], 'a payment needs a wallet');
$rest = $decode($debt(['action' => 'paid', 'person' => 'Andi', 'wallet' => 'Jago']));
check($rest['paid'] === 60000 && $rest['settled'] === true, 'no amount settles everything that is open');
check($db->query("SELECT status FROM assistant_debts WHERE person_key = 'andi'")->fetchColumn() === 'paid', 'a settled debt is marked paid');
check($decode($debt(['action' => 'paid', 'person' => 'andi', 'wallet' => 'Jago']))['saved'] === false, 'there is nothing left to pay once settled');
$before = count($created());
$over = $decode($debt(['action' => 'paid', 'person' => 'citra', 'amount' => 90000, 'wallet' => 'Cash']));
check($over['paid'] === 75000 && $over['excess'] === 15000 && (float) $row($created()[$before])['amount'] === 75000.0, 'paying more than is open records only what was owed and says so');

// --- paying what the user owes: the oldest debt goes first
$debt(['action' => 'add', 'person' => 'Eko', 'direction' => 'i_owe_goods', 'amount' => 200000, 'note' => 'tiket']);
$db->exec("UPDATE assistant_debts SET created_at = created_at - 1000000 WHERE person_key = 'eko'");
$debt(['action' => 'add', 'person' => 'Eko', 'direction' => 'i_owe_goods', 'amount' => 100000, 'note' => 'pulsa']);
$before = count($created());
$payGoods = $decode($debt(['action' => 'paid', 'person' => 'eko', 'amount' => 250000, 'wallet' => 'BCA']));
check($payGoods['remaining'] === 50000 && $payGoods['money'] === 'out', 'paying an unpaid purchase takes money out of the wallet');
check($row($created()[$before]) === ['name' => 'Bayar utang barang ke Eko', 'amount' => -250000.0, 'type' => 'Pengeluaran', 'wallet' => 'BCA'], 'the first payment on a purchase is where the money leaves (' . json_encode($row($created()[$before])) . ')');
$remaining = $db->query("SELECT note, amount, status FROM assistant_debts WHERE person_key = 'eko' ORDER BY created_at")->fetchAll();
check($remaining[0]['status'] === 'paid' && (int) $remaining[1]['amount'] === 50000, 'the oldest debt is paid first');
$before = count($created());
$payBorrow = $decode($debt(['action' => 'paid', 'person' => 'dewi', 'amount' => 200000, 'wallet' => 'Dana']));
check($row($created()[$before])['name'] === 'Bayar utang ke Dewi' && $row($created()[$before])['amount'] === -200000.0, 'repaying borrowed money takes money out');

// --- a person on both sides must be asked about
$debt(['action' => 'add', 'person' => 'Fani', 'direction' => 'owed_to_me', 'amount' => 30000, 'wallet' => 'Cash']);
$debt(['action' => 'add', 'person' => 'Fani', 'direction' => 'i_owe', 'amount' => 70000, 'wallet' => 'Cash']);
$ambiguous = $debt(['action' => 'paid', 'person' => 'fani', 'wallet' => 'Cash']);
check(!$ambiguous['ok'] && str_contains($ambiguous['result'], 'both sides'), 'settling someone who is owed and owing is not guessed');
check(!$debt(['action' => 'delete', 'person' => 'fani'])['ok'], 'deleting someone on both sides is not guessed either');
check($decode($debt(['action' => 'paid', 'person' => 'fani', 'direction' => 'owed_to_me', 'wallet' => 'Cash']))['paid'] === 30000, 'a stated direction picks the side');

// --- delete puts back what the debt moved
$before = count($created());
$del = $decode($debt(['action' => 'delete', 'person' => 'Dewi']));
check($del['deleted'] === 1 && $del['balance_restored'] === 300000, 'deleting an open borrowed debt restores the open part (' . json_encode($del) . ')');
check($row($created()[$before]) === ['name' => 'Batal pinjam dari Dewi', 'amount' => -300000.0, 'type' => 'Pengeluaran', 'wallet' => 'Dana'], 'the borrowed money is taken back out');
check((int) $db->query("SELECT COUNT(*) FROM assistant_debts WHERE person_key = 'dewi'")->fetchColumn() === 0, 'the record is gone');
$debt(['action' => 'add', 'person' => 'Gita', 'direction' => 'owed_to_me', 'amount' => 80000, 'wallet' => 'OVO']);
$before = count($created());
$undoLend = $decode($debt(['action' => 'delete', 'person' => 'gita']));
check($row($created()[$before]) === ['name' => 'Batal talangin Gita', 'amount' => 80000.0, 'type' => 'Pemasukan', 'wallet' => 'OVO'], 'a cancelled loan gives the money back to the wallet');
$before = count($created());
$undoGoods = $decode($debt(['action' => 'delete', 'person' => 'dian']));
check($undoGoods['deleted'] === 1 && $undoGoods['balance_restored'] === 0 && count($created()) === $before, 'deleting an unpaid purchase leaves the balance alone');
$before = count($created());
check($decode($debt(['action' => 'delete', 'person' => 'andi']))['deleted'] === 0 && count($created()) === $before, 'a settled debt is not deleted by default');
$settledAll = $decode($debt(['action' => 'delete', 'person' => 'andi', 'scope' => 'all']));
check($settledAll['deleted'] === 1 && $settledAll['balance_restored'] === 0 && count($created()) === $before, 'scope all clears settled history without touching the balance');
check($decode($debt(['action' => 'delete', 'person' => 'nobody']))['deleted'] === 0, 'deleting an unknown person says there is nothing');

// --- atomicity: a ledger failure leaves no debt behind
$opsFailWrites = true;
$failedAdd = $debt(['action' => 'add', 'person' => 'Hana', 'direction' => 'owed_to_me', 'amount' => 20000, 'wallet' => 'Cash']);
check(!$failedAdd['ok'] && (int) $db->query("SELECT COUNT(*) FROM assistant_debts WHERE person_key = 'hana'")->fetchColumn() === 0, 'a failed ledger write rolls the debt back');
$opsFailWrites = false;
$debt(['action' => 'add', 'person' => 'Ina', 'direction' => 'owed_to_me', 'amount' => 20000, 'wallet' => 'Cash']);
$opsFailWrites = true;
$failedPay = $debt(['action' => 'paid', 'person' => 'ina', 'amount' => 5000, 'wallet' => 'Cash']);
check(!$failedPay['ok'] && (int) $db->query("SELECT amount FROM assistant_debts WHERE person_key = 'ina'")->fetchColumn() === 20000, 'a failed ledger write leaves a payment unrecorded');
$failedDelete = $debt(['action' => 'delete', 'person' => 'ina']);
check(!$failedDelete['ok'] && (int) $db->query("SELECT COUNT(*) FROM assistant_debts WHERE person_key = 'ina'")->fetchColumn() === 1, 'a failed reversal keeps the debt, so it is not reversed twice later');
$opsFailWrites = false;

// --- phone numbers and the two-step reminder
$noPhone = $decode($debt(['action' => 'remind', 'person' => 'Ina']));
check($noPhone['ready'] === false && str_contains($noPhone['message'], 'phone'), 'a reminder without a number says so');
check(!$debt(['action' => 'set_phone', 'person' => 'Ina', 'phone' => 'abc'])['ok'], 'an unreadable number is refused');
check($decode($debt(['action' => 'set_phone', 'person' => 'Zed', 'phone' => '0812-3456-7890']))['saved'] === false, 'a number needs an open debt to attach to');
$phone = $decode($debt(['action' => 'set_phone', 'person' => 'Ina', 'phone' => '0812-3456-7890']));
check($phone['saved'] === true && $phone['phone'] === '+6281234567890', 'a number is normalised to 62...');
$wahaCalls = [];
$remind = $decode($debt(['action' => 'remind', 'person' => 'ina']));
check($remind['ready'] === true && $remind['sent'] === false && $remind['to'] === '+6281234567890' && $remind['total'] === 20000, 'remind builds a draft (' . json_encode($remind) . ')');
check($remind['draft'] === 'Halo Ina, mau ingetin aja soal Rp20.000 yang kemarin ya. Kalau udah ditransfer kabarin aja. Makasih!', 'the draft is the bot\'s wording');
check($wahaCalls === [], 'remind never sends anything');
$bare = $debt(['action' => 'send_reminder', 'person' => 'ina']);
check(!$bare['ok'] && $wahaCalls === [], 'send_reminder without an approved draft sends nothing');
$forged = $debt(['action' => 'send_reminder', 'person' => 'ina', 'to' => ''] );
check(!$forged['ok'] && $wahaCalls === [], 'an empty recipient sends nothing');
$debt(['action' => 'add', 'person' => 'Joko', 'direction' => 'i_owe_goods', 'amount' => 90000, 'note' => 'pulsa']);
$debt(['action' => 'set_phone', 'person' => 'Joko', 'phone' => '081299990000']);
check($decode($debt(['action' => 'remind', 'person' => 'joko']))['ready'] === false, 'the user\'s own debts are never collected');
$debt(['action' => 'add', 'person' => 'Kiki', 'direction' => 'owed_to_me', 'amount' => 10000, 'wallet' => 'Cash', 'phone' => '081355550000']);
$debt(['action' => 'add', 'person' => 'Kiki', 'direction' => 'owed_to_me', 'amount' => 15000, 'wallet' => 'Cash']);
check($decode($debt(['action' => 'remind', 'person' => 'kiki']))['total'] === 25000, 'a number given once covers every debt of that person');

// --- the approval gate for messages to other people
$modeOf = fn (int $value, array $extra = []) => $extra + ['confirm_mutations' => $value !== ASSISTANT_APPROVAL_OFF, 'approval_mode' => $value, 'waha_owner' => '081200000001'];
foreach ([ASSISTANT_APPROVAL_OFF, ASSISTANT_APPROVAL_SMART, ASSISTANT_APPROVAL_ALL] as $approval) {
    check(assistant_call_needs_approval($modeOf($approval), 'whatsapp', ['action' => 'send', 'to' => '081234567890', 'message' => 'hai']), 'a message to someone else is always held (mode ' . $approval . ')');
    check(assistant_call_needs_approval($modeOf($approval), 'debts', ['action' => 'send_reminder', 'person' => 'Ina']), 'a reminder to a debtor is always held (mode ' . $approval . ')');
}
check(!assistant_call_needs_approval($modeOf(ASSISTANT_APPROVAL_OFF), 'whatsapp', ['action' => 'send', 'to' => 'me', 'message' => 'hai']), 'Never lets a message to the user\'s own number through');
check(!assistant_call_needs_approval($modeOf(ASSISTANT_APPROVAL_OFF), 'whatsapp', ['action' => 'send', 'to' => '+62 812-0000-0001', 'message' => 'hai']), 'the user\'s own number is recognised in any format');
check(assistant_call_needs_approval($modeOf(ASSISTANT_APPROVAL_SMART), 'whatsapp', ['action' => 'send', 'to' => 'me', 'message' => 'hai']), 'smart mode still holds WhatsApp: it is not a routine tool');
check(assistant_call_needs_approval($modeOf(ASSISTANT_APPROVAL_OFF, ['waha_owner' => '']), 'whatsapp', ['action' => 'send', 'to' => 'me', 'message' => 'hai']), '"me" with no own number set counts as someone else');
check(assistant_call_needs_approval($modeOf(ASSISTANT_APPROVAL_OFF), 'whatsapp', ['action' => 'send', 'message' => 'hai']), 'a send with no recipient is held');
check(!in_array('whatsapp', ASSISTANT_ROUTINE_TOOLS, true) && in_array('send_reminder', ASSISTANT_HELD_ACTIONS, true), 'neither whatsapp nor send_reminder is routine');
$smart = $modeOf(ASSISTANT_APPROVAL_SMART);
check(!assistant_call_needs_approval($smart, 'debts', ['action' => 'add']) && !assistant_call_needs_approval($smart, 'debts', ['action' => 'paid']), 'smart lets debts be recorded and paid');
check(assistant_call_needs_approval($smart, 'debts', ['action' => 'delete']), 'smart still holds a debt delete');
check(!assistant_call_needs_approval($smart, 'debts', ['action' => 'list']) && !assistant_call_needs_approval($smart, 'debts', ['action' => 'remind']), 'listing debts and drafting a reminder never prompt');
check(!assistant_call_needs_approval($smart, 'recurring', ['action' => 'add']) && !assistant_call_needs_approval($smart, 'packages', ['action' => 'add']) && !assistant_call_needs_approval($smart, 'schedule', ['action' => 'create']), 'smart lets bills, packages and schedules through');
check(!assistant_call_needs_approval($smart, 'packages', ['action' => 'check']) && !assistant_call_needs_approval($smart, 'recurring', ['action' => 'list']), 'checking a package and listing bills never prompt');
check(assistant_call_needs_approval($modeOf(ASSISTANT_APPROVAL_ALL), 'debts', ['action' => 'add']), 'ask-everything holds a debt');

// The card shows what will be sent, built by the server.
$prepared = assistant_prepare_approval($db, $opsConfig, ['id' => 'c1', 'name' => 'debts', 'arguments' => ['action' => 'send_reminder', 'person' => 'ina', 'to' => '08999999999', 'message' => 'Bayar sekarang atau kena denda!']]);
check($prepared['arguments']['to'] === '+6281234567890' && $prepared['arguments']['message'] === $remind['draft'], 'the model cannot choose the recipient or the words of a reminder');
$preparedWa = assistant_prepare_approval($db, $opsConfig, ['id' => 'c2', 'name' => 'whatsapp', 'arguments' => ['action' => 'send', 'to' => '0812 3456 7890', 'message' => 'Halo']]);
check($preparedWa['arguments']['to'] === '+6281234567890' && $preparedWa['arguments']['message'] === 'Halo', 'the card shows the normalised number and the exact message');
check(assistant_prepare_approval($db, $opsConfig, ['id' => 'c3', 'name' => 'lifeos_notes', 'arguments' => ['action' => 'list']])['arguments'] === ['action' => 'list'], 'other calls are left as they are');

// Park, decline and approve a real send.
$sendThread = assistant_create_thread($db, 'send');
$wahaCalls = [];
$parkId = assistant_pending_park($db, $sendThread, $prepared);
$declined = assistant_pending_resolve($db, $sendThread, $opsConfig, $parkId, false);
check(!$declined['ok'] && $wahaCalls === [], 'a declined reminder is never sent');
$parkId = assistant_pending_park($db, $sendThread, $prepared);
$sent = assistant_pending_resolve($db, $sendThread, $opsConfig, $parkId, true);
check($sent['ok'] && count($wahaCalls) === 1, 'an approved reminder is sent once (' . $sent['result'] . ')');
check($wahaCalls[0]['url'] === 'http://127.0.0.1:3000/api/sendText' && $wahaCalls[0]['body'] === ['chatId' => '6281234567890@c.us', 'text' => $remind['draft'], 'session' => 'default'], 'WAHA gets the approved number and the exact draft (' . json_encode($wahaCalls[0]['body']) . ')');
check(in_array('X-Api-Key: waha-secret-key', $wahaCalls[0]['headers'], true), 'the WAHA key travels in a header');

// --- the agent loop itself: Never mode still parks a message to someone else
$modelQueue = [];
$modelHttp = function (string $method, string $url, array $headers, ?string $body) use (&$modelQueue) {
    $next = array_shift($modelQueue);
    $message = ['content' => $next['text'] ?? 'ok'];
    if (!empty($next['calls'])) $message['tool_calls'] = array_map(fn ($call) => ['id' => $call['id'], 'type' => 'function', 'function' => ['name' => $call['name'], 'arguments' => json_encode($call['arguments'])]], $next['calls']);
    return ['status' => 200, 'body' => json_encode(['choices' => [['message' => $message]]])];
};
$loopConfig = ['ai_http' => $modelHttp, 'provider' => 'openai_compatible', 'model' => 'test', 'baseUrl' => 'http://127.0.0.1:9/v1', 'key' => 'sk', 'enabled_tools' => [], 'system_prompt' => 'test', 'configured' => true, 'confirm_mutations' => false, 'approval_mode' => ASSISTANT_APPROVAL_OFF] + $opsConfig;
$loopThread = assistant_create_thread($db, 'loop send');
assistant_append($db, $loopThread, 'user', 'kirim wa ke 081234567890: besok ketemu jam 9');
$wahaCalls = [];
$modelQueue = [['text' => '', 'calls' => [['id' => 'w1', 'name' => 'whatsapp', 'arguments' => ['action' => 'send', 'to' => '081234567890', 'message' => 'Besok ketemu jam 9']]]]];
$turn = assistant_run_turn($db, $loopThread, $loopConfig);
check($turn['status'] === 'pending' && $wahaCalls === [], 'Never mode still waits for a click before messaging someone else');
check($turn['pending'][0]['tool'] === 'whatsapp' && $turn['pending'][0]['arguments']['to'] === '+6281234567890' && $turn['pending'][0]['arguments']['message'] === 'Besok ketemu jam 9', 'the approval card carries the number and the exact message');
$resolved = assistant_pending_resolve($db, $loopThread, $loopConfig, $turn['pending'][0]['id'], true);
check($resolved['ok'] && count($wahaCalls) === 1 && $wahaCalls[0]['body']['text'] === 'Besok ketemu jam 9', 'approving sends exactly that text');
$modelQueue = [['text' => '', 'calls' => [['id' => 'w2', 'name' => 'whatsapp', 'arguments' => ['action' => 'send', 'to' => 'me', 'message' => 'catatan buat diri sendiri']]]]];
$wahaCalls = [];
$ownTurn = assistant_run_turn($db, $loopThread, $loopConfig);
check($ownTurn['status'] === 'done' && count($wahaCalls) === 1 && $wahaCalls[0]['body']['chatId'] === '6281200000001@c.us', 'in Never mode a message to the user\'s own number goes straight through');
check($lastSource($loopThread) === 'llm', 'a model reply with no Jev reading is labelled llm');
$modelQueue = [['text' => 'Siap.', 'calls' => []]];
assistant_run_turn($db, $loopThread, $loopConfig + ['preflight_hint' => '[hint]']);
check($lastSource($loopThread) === 'jev+llm', 'a model reply routed by Jev is labelled jev+llm');
$modelQueue = [['text' => '', 'calls' => [['id' => 'd1', 'name' => 'debts', 'arguments' => ['action' => 'send_reminder', 'person' => 'ina', 'message' => 'ancam dia']]]]];
$wahaCalls = [];
$reminderTurn = assistant_run_turn($db, $loopThread, $loopConfig);
check($reminderTurn['status'] === 'pending' && $wahaCalls === [] && $reminderTurn['pending'][count($reminderTurn['pending']) - 1]['arguments']['message'] === $remind['draft'], 'a reminder is parked with the server\'s own wording even in Never mode');
$modelQueue = [['text' => '', 'calls' => [['id' => 'd2', 'name' => 'debts', 'arguments' => ['action' => 'add', 'person' => 'Lala', 'direction' => 'i_owe_goods', 'amount' => 45000, 'note' => 'beli kaos']]]], ['text' => 'Dicatat.']];
$addTurn = assistant_run_turn($db, $loopThread, $loopConfig);
check($addTurn['status'] === 'done' && (int) $db->query("SELECT COUNT(*) FROM assistant_debts WHERE person_key = 'lala'")->fetchColumn() === 1, 'recording a debt runs without a click when approvals are off');

// --- WhatsApp: the tool and its connection
$wa = fn (array $input, ?array $cfg = null) => assistant_run_tool('whatsapp', $input, $db, $cfg ?? $opsConfig);
$wahaCalls = [];
check($wa(['action' => 'send', 'to' => '+62 812-3456-7890', 'message' => 'Halo'])['ok'] && $wahaCalls[0]['body']['chatId'] === '6281234567890@c.us', 'a number is normalised to a chat id');
check(!$wa(['action' => 'send', 'to' => '12', 'message' => 'Halo'])['ok'], 'a number that is too short is refused');
check(!$wa(['action' => 'send', 'to' => 'budi', 'message' => 'Halo'])['ok'], 'a name is not a number');
check(!$wa(['action' => 'send', 'to' => '081234567890', 'message' => '  '])['ok'], 'an empty message is refused');
check(!$wa(['action' => 'send', 'to' => '081234567890', 'message' => str_repeat('x', 4001)])['ok'], 'a huge message is refused');
$countBefore = count($wahaCalls);
$noOwner = $wa(['action' => 'send', 'to' => 'me', 'message' => 'x'], ['waha_owner' => ''] + $opsConfig);
check(!$noOwner['ok'] && count($wahaCalls) === $countBefore, '"me" without an own number sends nothing');
$unconfigured = $wa(['action' => 'send', 'to' => '081234567890', 'message' => 'x'], ['waha_url' => ''] + $opsConfig);
check(!$unconfigured['ok'] && str_contains($unconfigured['result'], 'Settings'), 'an unconfigured gateway tells the user where to set it up');
$lidOwner = $wa(['action' => 'send', 'to' => 'me', 'message' => 'x'], ['waha_owner' => '123456789012345@lid'] + $opsConfig);
check($lidOwner['ok'] && $wahaCalls[count($wahaCalls) - 1]['body']['chatId'] === '123456789012345@lid', 'an own chat id such as @lid is used as given');
$wahaStatus = 401;
$rejected = $wa(['action' => 'send', 'to' => '081234567890', 'message' => 'x']);
check(!$rejected['ok'] && str_contains($rejected['result'], 'rejected') && !str_contains($rejected['result'], 'waha-secret-key'), 'a rejected key is reported without repeating it');
$wahaStatus = 201;
fails(fn () => waha_base_url('http://example.com'), 'http to another host is refused', 'https://');
fails(fn () => waha_base_url('https://user:pw@example.com'), 'credentials in the address are refused');
check(waha_base_url('https://waha.example.com/') === 'https://waha.example.com' && waha_base_url('http://localhost:3000') === 'http://localhost:3000', 'https anywhere and http on this machine are accepted');
check(waha_phone('0812-3456-7890') === '6281234567890' && waha_phone('81234567890') === '6281234567890' && waha_phone('123') === '' && waha_phone('') === '', 'phone normalisation');

$savedWa = assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'm', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => 'sk-x', 'waha_url' => 'https://waha.example.com/', 'waha_session' => 'main', 'waha_owner' => '0812 0000 0001', 'waha_key' => 'waha-live-key', 'binderbyte_key' => 'bb-live-key', 'system_prompt' => '', 'enabled_tools' => []]);
check($savedWa['wahaUrl'] === 'https://waha.example.com' && $savedWa['wahaSession'] === 'main' && $savedWa['wahaOwner'] === '0812 0000 0001' && $savedWa['hasWahaKey'] && $savedWa['hasBinderbyteKey'], 'the WhatsApp settings are saved');
check(!str_contains(json_encode($savedWa), 'waha-live-key') && !str_contains(json_encode($savedWa), 'bb-live-key'), 'neither new key ever appears in the settings view');
$waRow = assistant_settings($db);
check(str_starts_with((string) $waRow['waha_secret'], 'v1:') && str_starts_with((string) $waRow['binderbyte_secret'], 'v1:') && !str_contains((string) $waRow['waha_secret'], 'waha-live-key'), 'both keys are sealed at rest');
check(assistant_config($db)['waha_key'] === 'waha-live-key' && assistant_config($db)['binderbyte_key'] === 'bb-live-key' && assistant_config($db)['waha_url'] === 'https://waha.example.com', 'the keys decrypt for use');
assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'm', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => '', 'system_prompt' => '', 'enabled_tools' => []]);
check(assistant_config($db)['waha_key'] === 'waha-live-key' && assistant_config($db)['waha_url'] === 'https://waha.example.com' && assistant_config($db)['waha_owner'] === '0812 0000 0001', 'a save that omits the WhatsApp fields keeps them');
assistant_save_settings($db, ['provider' => 'openai_compatible', 'model' => 'm', 'base_url' => 'http://127.0.0.1:20128/v1', 'api_key' => '', 'clear_waha_key' => true, 'clear_binderbyte_key' => true, 'waha_url' => '', 'system_prompt' => '', 'enabled_tools' => []]);
check(assistant_config($db)['waha_key'] === '' && assistant_config($db)['binderbyte_key'] === '' && assistant_config($db)['waha_url'] === '' && assistant_settings_view($db)['hasWahaKey'] === false, 'the WhatsApp settings can be cleared');
fails(fn () => assistant_save_settings($db, ['provider' => '', 'waha_url' => 'http://example.com', 'system_prompt' => '', 'enabled_tools' => []]), 'an insecure WAHA address is refused', 'https://');
fails(fn () => assistant_save_settings($db, ['provider' => '', 'waha_session' => 'bad session!', 'system_prompt' => '', 'enabled_tools' => []]), 'a bad session name is refused', 'session');
fails(fn () => assistant_save_settings($db, ['provider' => '', 'waha_owner' => 'not a number', 'system_prompt' => '', 'enabled_tools' => []]), 'a bad own number is refused', 'WhatsApp number');
assistant_save_settings($db, ['provider' => '', 'waha_session' => '', 'waha_owner' => '', 'system_prompt' => '', 'enabled_tools' => []]);
check(assistant_config($db)['waha_session'] === 'default' && assistant_config($db)['waha_owner'] === '', 'a blank session means default, and the own number can be cleared');

// --- recurring bills
$rec = fn (array $input, ?array $cfg = null) => assistant_run_tool('recurring', $input, $db, $cfg ?? $opsConfig);
$recAdd = $decode($rec(['action' => 'add', 'name' => 'Netflix', 'amount' => 54, 'wallet' => 'dana', 'day_of_month' => 5]));
check($recAdd['saved'] === true && $recAdd['amount'] === 54000 && $recAdd['wallet'] === 'Dana' && $recAdd['category'] === 'Tagihan', 'a bill is saved with a full-rupiah amount, the real wallet and the Tagihan category (' . json_encode($recAdd) . ')');
check(str_contains($recAdd['charged'], 'tools/charge-recurring.php'), 'the answer says who writes the monthly row');
check($decode($rec(['action' => 'add', 'name' => ' netflix ', 'amount' => 60000, 'wallet' => 'Dana', 'day_of_month' => 7]))['duplicate'] === true, 'the same bill is not added twice');
check(!$rec(['action' => 'add', 'name' => 'Kos', 'amount' => 800000, 'wallet' => 'Dana'])['ok'] && !$rec(['action' => 'add', 'name' => 'Kos', 'amount' => 800000, 'wallet' => 'Dana', 'day_of_month' => 32])['ok'], 'a day of the month is required');
check(!$rec(['action' => 'add', 'name' => 'Kos', 'amount' => 800000, 'wallet' => 'gopay', 'day_of_month' => 1])['ok'], 'an unknown wallet is refused');
check($decode($rec(['action' => 'add', 'name' => 'Listrik', 'amount' => 0, 'wallet' => 'BCA', 'day_of_month' => 31, 'category' => 'Tagihan']))['amount'] === 0, 'amount 0 means the amount changes');
$rec(['action' => 'add', 'name' => 'Gym', 'amount' => 150000, 'wallet' => 'Cash', 'day_of_month' => 10]);
$recList = $decode($rec(['action' => 'list']));
check(array_column($recList['active'], 'name') === ['Netflix', 'Gym', 'Listrik'] && $recList['monthly_total'] === 204000, 'the list is ordered by day with a monthly total');
check($decode($rec(['action' => 'stop', 'name' => 'GYM']))['active'] === false && count($decode($rec(['action' => 'list']))['paused']) === 1, 'a bill can be paused by name');
check($decode($rec(['action' => 'stop', 'name' => 'gym']))['saved'] === true, 'pausing twice is harmless');
check($decode($rec(['action' => 'stop', 'name' => 'Nonexistent']))['saved'] === false, 'an unknown bill is reported');
check($decode($rec(['action' => 'resume', 'name' => 'gym']))['active'] === true, 'a bill can be resumed');
$rec(['action' => 'stop', 'name' => 'gym']);

// --- the monthly job
$tz = new DateTimeZone('UTC');
$day = fn (string $date) => new DateTimeImmutable($date, $tz);
$beforeRun = count($created());
$run = recurring_charge_due($db, $opsConfig, $day('2026-10-04'));
check($run['charged'] === [] && count($created()) === $beforeRun, 'nothing is charged before the bill\'s day');
$run = recurring_charge_due($db, $opsConfig, $day('2026-10-05'));
check(count($run['charged']) === 1 && str_starts_with($run['charged'][0], 'Netflix Rp54.000'), 'a bill is charged on its day (' . json_encode($run) . ')');
$billRow = $created()[$beforeRun];
check($row($billRow) === ['name' => 'Netflix', 'amount' => -54000.0, 'type' => 'Pengeluaran', 'wallet' => 'Dana'] && $billRow['properties']['Date']['date']['start'] === '2026-10-05' && $billRow['properties']['Category']['select']['name'] === 'Tagihan', 'the ledger row is the bill, dated on its due day');
$run = recurring_charge_due($db, $opsConfig, $day('2026-10-05'));
check($run['charged'] === [] && count($created()) === $beforeRun + 1, 'running again the same day charges nothing more');
$run = recurring_charge_due($db, $opsConfig, $day('2026-10-28'));
check($run['charged'] === [] && count($created()) === $beforeRun + 1, 'running later in the month charges nothing more');
check(recurring_charge_due($db, $opsConfig, $day('2026-11-03'))['charged'] === [], 'next month waits for the day');
$late = recurring_charge_due($db, $opsConfig, $day('2026-11-09'));
check(count($late['charged']) === 1 && $created()[$beforeRun + 1]['properties']['Date']['date']['start'] === '2026-11-05', 'a job that ran a few days late still charges the month, dated on the due day');
check($late['reminders'] === [], 'a variable bill is not named on a day that is not its own');
$feb = $day('2027-02-28');
$febRun = recurring_charge_due($db, $opsConfig, $feb);
check($febRun['reminders'] === ['Listrik'], 'a day-31 variable bill is reported on the last day of a short month');
check(!in_array('Listrik', array_map(fn ($body) => $body['properties']['Name']['title'][0]['text']['content'], array_slice($created(), $beforeRun)), true), 'no row was ever written for the variable bill');
check(recurring_due_date(['active' => 1, 'amount' => 1000, 'last_charged' => '', 'day_of_month' => 31], $day('2026-02-27')) === null && recurring_due_date(['active' => 1, 'amount' => 1000, 'last_charged' => '', 'day_of_month' => 31], $day('2026-02-28')) === '2026-02-28', 'day 31 falls due on the 28th of February');
check(recurring_due_date(['active' => 0, 'amount' => 1000, 'last_charged' => '', 'day_of_month' => 1], $day('2026-02-28')) === null, 'a paused bill is never due');
// A failed write releases the claim so the next run retries, and a retry never doubles.
$rec(['action' => 'add', 'name' => 'Spotify', 'amount' => 55000, 'wallet' => 'OVO', 'day_of_month' => 1]);
$opsFailWrites = true;
$failRun = recurring_charge_due($db, $opsConfig, $day('2026-12-02'));
check($failRun['failed'] !== [] && $failRun['charged'] === [], 'a failed ledger write is reported');
check($db->query("SELECT last_charged FROM assistant_recurring WHERE name_key = 'spotify'")->fetchColumn() === '', 'the failed bill is released so it is retried');
$opsFailWrites = false;
$ledgerRows = count($created());
$retry = recurring_charge_due($db, $opsConfig, $day('2026-12-02'));
check(count($retry['charged']) >= 1 && count($created()) > $ledgerRows, 'the next run charges what failed');
$ledgerRows = count($created());
recurring_charge_due($db, $opsConfig, $day('2026-12-02'));
check(count($created()) === $ledgerRows, 'and a further run charges nothing again');
$claimedBefore = (string) $db->query("SELECT last_charged FROM assistant_recurring WHERE name_key = 'netflix'")->fetchColumn();
$noNotion = recurring_charge_due($db, $config, $day('2027-03-20'));
check($noNotion['failed'] !== [] && $noNotion['charged'] === [] && (string) $db->query("SELECT last_charged FROM assistant_recurring WHERE name_key = 'netflix'")->fetchColumn() === $claimedBefore, 'without Notion nothing is charged and the claim is released');

// --- packages
$pkg = fn (array $input, ?array $cfg = null) => assistant_run_tool('packages', $input, $db, $cfg ?? $opsConfig);
$noCourier = $pkg(['action' => 'add', 'resi' => 'jx 123', 'item' => 'sepatu']);
check(!$noCourier['ok'] && str_contains($noCourier['result'], 'courier') && str_contains($noCourier['result'], 'never guess'), 'a missing courier is asked about, not guessed');
check((int) $db->query('SELECT COUNT(*) FROM assistant_packages')->fetchColumn() === 0, 'nothing is stored without a courier');
check(!$pkg(['action' => 'add', 'resi' => 'JX123', 'courier' => 'fedex'])['ok'], 'an unsupported courier is refused');
check(!$pkg(['action' => 'add', 'courier' => 'jne'])['ok'], 'a waybill number is required');
$pkgAdd = $decode($pkg(['action' => 'add', 'resi' => 'jx-123', 'courier' => 'J&T', 'item' => 'Sepatu']));
check($pkgAdd['saved'] === true && $pkgAdd['resi'] === 'JX123' && $pkgAdd['courier'] === 'J&T' && $pkgAdd['owner_number_saved'] === null, 'a package is tracked with a clean resi and the courier name (' . json_encode($pkgAdd) . ')');
check($decode($pkg(['action' => 'add', 'resi' => 'JX123', 'courier' => 'jnt']))['already_tracked'] === true, 'tracking the same resi twice is reported');
$pkgOwner = $decode($pkg(['action' => 'add', 'resi' => 'SP999', 'courier' => 'shopee', 'item' => 'Tas', 'ownerName' => 'Budi', 'ownerPhone' => '08123456789']));
check($pkgOwner['owner_number_saved'] === '+628123456789' && str_contains($pkgOwner['note'], 'NOT sent'), 'an owner\'s number is kept, with a note that nothing is sent by itself');
check(!$pkg(['action' => 'add', 'resi' => 'XX1', 'courier' => 'jne', 'ownerName' => 'Budi', 'ownerPhone' => '12345'])['ok'], 'a number that is not an Indonesian mobile number is refused');
$ownerOnly = $decode($pkg(['action' => 'add', 'resi' => 'XX2', 'courier' => 'jne', 'ownerName' => 'Sari']));
check($ownerOnly['owner_number_saved'] === null && (int) $db->query("SELECT notify_owner FROM assistant_packages WHERE resi = 'XX2'")->fetchColumn() === 0, 'an owner without a number is never marked to be told');
$pkgList = $decode($pkg(['action' => 'list']));
check(count($pkgList['packages']) === 3 && $pkgList['packages'][1]['owner'] === 'Budi (number saved: +628123456789)', 'list shows tracked packages and their owners');
$bbCalls = [];
$wahaCalls = [];
$checked = $decode($pkg(['action' => 'check', 'resi' => 'jx123']));
$p = $checked['packages'][0];
check($p['checked'] === true && $p['status'] === 'ON PROCESS' && $p['changed'] === true && $p['last_update'] === '2026-10-30 09:15:00 - Dikirim ke Bandung (Jakarta)', 'check reports the newest courier event (' . json_encode($p) . ')');
check($bbCalls === [['api_key' => 'bb-secret-key', 'courier' => 'jnt', 'awb' => 'JX123']], 'the courier is asked with the stored courier code');
check($db->query("SELECT status FROM assistant_packages WHERE resi = 'JX123'")->fetchColumn() === 'ON PROCESS', 'the new status is remembered');
$same = $decode($pkg(['action' => 'check', 'resi' => 'JX123']))['packages'][0];
check($same['changed'] === false && !isset($same['owner_message']), 'an unchanged status is not reported as news');
$db->exec("INSERT INTO assistant_packages (user_id, resi, courier, item, status, owner_name, owner_phone, notify_owner, created_at, updated_at) VALUES (1, 'DELIV1', 'jne', 'Buku', 'Menunggu', 'Rina', '628111222333', 1, 1, 1)");
$delivered = $decode($pkg(['action' => 'check', 'resi' => 'DELIV1']))['packages'][0];
check($delivered['delivered'] === true && $delivered['removed_from_tracking'] === true && (int) $db->query("SELECT COUNT(*) FROM assistant_packages WHERE resi = 'DELIV1'")->fetchColumn() === 0, 'a delivered package stops being tracked');
check($delivered['owner_message']['to'] === '+628111222333' && str_contains($delivered['owner_message']['draft'], 'Halo Rina') && $wahaCalls === [], 'the owner gets a draft only: the check sends nothing');
$unknown = $decode($pkg(['action' => 'check', 'resi' => 'SP999']))['packages'][0];
check($unknown['checked'] === false && !str_contains(json_encode($unknown), 'bb-secret-key'), 'a courier that does not know the resi yet is reported without the key');
$noKey = $pkg(['action' => 'check', 'resi' => 'JX123'], ['binderbyte_key' => ''] + $opsConfig);
check(!$noKey['ok'] && str_contains($noKey['result'], 'Binderbyte'), 'checking without a courier key says what to set up');
check($pkg(['action' => 'check', 'resi' => 'NOPE'])['ok'] && $decode($pkg(['action' => 'check', 'resi' => 'NOPE']))['packages'] === [], 'checking an unknown resi is not an error');
$ambiguousDone = $pkg(['action' => 'done']);
check(!$ambiguousDone['ok'] && str_contains($ambiguousDone['result'], 'Which package'), 'stopping with several packages tracked asks which');
check($decode($pkg(['action' => 'done', 'resi' => 'SP999']))['removed'] === true && (int) $db->query("SELECT COUNT(*) FROM assistant_packages WHERE resi = 'SP999'")->fetchColumn() === 0, 'done removes the row for real');
check($decode($pkg(['action' => 'done', 'resi' => 'SP999']))['removed'] === false, 'removing it twice is harmless');
check(packages_courier('Shopee Express') === 'spx' && packages_courier('j&t') === 'jnt' && packages_courier('Si Cepat') === 'sicepat' && packages_courier('') === '' && packages_courier('dhl') === '', 'courier names resolve to codes');

// --- schedule
$sch = fn (array $input, ?array $cfg = null) => assistant_run_tool('schedule', $input, $db, $cfg ?? $opsConfig);
$opsCalls = [];
$made = $decode($sch(['action' => 'create', 'title' => 'Kuliah', 'date' => '2026-11-02', 'start_time' => '9:30', 'end_time' => '11.00']));
check($made['saved'] === true && $made['start_time'] === '09:30' && $made['end_time'] === '11:00', 'a schedule is saved with clean times (' . json_encode($made) . ')');
$createSchedule = array_values(array_filter($created(), fn ($body) => ($body['parent']['data_source_id'] ?? '') === 'task-ds'))[0];
check($createSchedule['properties']['Date']['date'] === ['start' => '2026-11-02T09:30:00', 'end' => '2026-11-02T11:00:00', 'time_zone' => 'UTC'], 'Date holds the range, in the instance timezone');
check($createSchedule['properties']['Due Date']['date'] === ['start' => '2026-11-02T09:30:00', 'time_zone' => 'UTC'] && $createSchedule['properties']['Name']['title'][0]['text']['content'] === 'Kuliah', 'Due Date holds the start, like the bot writes it, in the Task Database');
$noEnd = $sch(['action' => 'create', 'title' => 'Meeting', 'date' => '2026-11-02', 'start_time' => '10:00']);
check(!$noEnd['ok'] && str_contains($noEnd['result'], 'ask when it ends'), 'a start without an end is ambiguous: the model is told to ask');
check(!$sch(['action' => 'create', 'title' => 'Meeting', 'date' => '2026-11-02', 'end_time' => '10:00'])['ok'], 'an end without a start is refused too');
check(!$sch(['action' => 'create', 'title' => 'Meeting', 'date' => '2026-11-02', 'start_time' => '11:00', 'end_time' => '10:00'])['ok'], 'an end before the start is refused');
check(!$sch(['action' => 'create', 'title' => 'Meeting', 'date' => '2026-11-02', 'start_time' => '25:00', 'end_time' => '26:00'])['ok'] && !$sch(['action' => 'create', 'title' => 'Meeting', 'date' => 'besok', 'start_time' => '10:00', 'end_time' => '11:00'])['ok'] && !$sch(['action' => 'create', 'date' => '2026-11-02', 'start_time' => '10:00', 'end_time' => '11:00'])['ok'], 'bad times, dates and a missing title are refused');
$opsCalls = [];
$events = $decode($sch(['action' => 'list', 'from' => '2026-10-31', 'to' => '2026-11-03']));
check(count($events['events']) === 1 && $events['events'][0] === ['id' => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'title' => 'Meeting tim', 'date' => '2026-10-31', 'start_time' => '10:00', 'end_time' => '11:30'], 'list returns schedules, not plain tasks (' . json_encode($events) . ')');
$listQuery = array_values(array_filter($opsCalls, fn ($call) => str_ends_with($call['url'], '/data_sources/task-ds/query')))[0]['body'];
check($listQuery['filter']['and'][0]['date']['on_or_after'] === '2026-10-31' && $listQuery['filter']['and'][1]['date']['on_or_before'] === '2026-11-03' && $listQuery['sorts'][0]['direction'] === 'ascending', 'list asks Notion for the range, soonest first');
check($decode($sch(['action' => 'list', 'date' => '2026-10-31']))['to'] === '2026-10-31', 'list for one day covers only that day');
$unlinked = $sch(['action' => 'list'], ['notion_token' => ''] + $opsConfig);
check(!$unlinked['ok'] && str_contains($unlinked['result'], 'not connected'), 'schedule without Notion says how to connect it');

// --- prompt and preflight
check(str_contains(ASSISTANT_CAPTURE_RULES, 'Quick capture and classification'), 'the capture rules keep their heading');
check(!str_contains(ASSISTANT_CAPTURE_RULES, 'not supported by this assistant yet'), 'debts are no longer declared unsupported');
foreach (['i_owe_goods', 'i_owe', 'owed_to_me', 'send_reminder', 'TWO steps', 'set_phone', 'day_of_month', 'courier', 'ownerPhone', 'start time AND end time', 'whatsapp'] as $phrase) {
    check(str_contains(ASSISTANT_CAPTURE_RULES, $phrase), 'the rules cover: ' . $phrase);
}
check(str_contains(ASSISTANT_CAPTURE_RULES, 'moneyline add only for the user\'s own share'), 'split bills log only the user\'s share as an expense');
$intents = preflight_questions()['intent']['criteria'];
foreach (['manage_debt', 'manage_recurring', 'track_package', 'create_schedule'] as $intent) check(isset($intents[$intent]) && $intents[$intent] !== '', 'the preflight knows ' . $intent);
check(str_starts_with($intents['manage_debt'], 'Mencatat, membayar, atau menagih utang-piutang') && str_starts_with($intents['track_package'], 'Menambah, mengecek, atau menghapus pelacakan paket.') && $intents['create_schedule'] === 'Membuat jadwal dengan waktu mulai dan selesai.', 'the criteria keep the bot\'s own sentence; examples were added after it');
$hintDebt = assistant_preflight_hint(['intent' => 'manage_debt', 'confidence' => 0.91, 'transaction' => 0.2, 'risk' => 2.0, 'category' => null]);
check(str_contains($hintDebt, 'intent=manage_debt') && str_contains($hintDebt, 'suggested_tool=debts'), 'a debt intent is passed to the model as a hint');
check(!str_contains(assistant_preflight_hint(['intent' => 'record_expense', 'confidence' => 0.9, 'transaction' => 0.9, 'risk' => 1.0, 'category' => 'Makan']), 'suggested_tool'), 'ledger intents carry no tool hint');
$debtJev = ['intent' => ['type' => 'choice', 'choice' => 'manage_debt', 'confidence' => 0.95], 'transaction_happened' => ['type' => 'noul', 'noul' => 0.9], 'category' => ['type' => 'choice', 'choice' => 'Lainnya', 'confidence' => 0.9], 'risk' => ['type' => 'score', 'score' => 2.0, 'confidence' => 0.9]];
$ledgerCalls = [];
$jevCalls = [];
$debtOutcome = assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($debtJev)] + $ledgerConfig, 'andi utang gw 50rb bca buat patungan makan bareng');
check($debtOutcome['turn'] === null && str_contains($debtOutcome['hint'], 'suggested_tool=debts') && $pageWrites() === [], 'a debt with words no rule explains goes to the model with a hint and is never shortcut to an expense');
$misread = $confident;
$ledgerCalls = [];
check(assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($misread)] + $ledgerConfig, 'gw talangin makan bertiga 150rb bca')['turn'] === null && $pageWrites() === [], 'even a confident expense reading is not shortcut when the message talks about covering someone');
check(preflight_looks_like_debt('split bill 90rb') && preflight_looks_like_debt('Pinjemin dong') && preflight_looks_like_debt('utang') && !preflight_looks_like_debt('20 beli kopken jago'), 'debt words are recognised');
$ledgerCalls = [];
check(assistant_preflight($db, $mainThread, $base + ['typesafe_http' => $jev($confident)] + $ledgerConfig, '20 beli kopken jago')['turn'] !== null, 'a plain expense is still shortcut');



// ------------------------------------------- app navigation, Pomodoro and notes search

assistant_ui_take();
$opened = assistant_run_tool('lifeos_app', ['action' => 'open', 'page' => 'finance'], $db, $config);
check($opened['ok'] && str_contains($opened['result'], 'finance'), 'open a known page succeeds');
check(assistant_ui_take() === [['type' => 'open', 'page' => 'finance']], 'the open action is queued for the browser');
check(assistant_ui_take() === [], 'taking the queue empties it');
check(!assistant_run_tool('lifeos_app', ['action' => 'open', 'page' => 'somewhere'], $db, $config)['ok'], 'an unknown page is refused');
check(!assistant_run_tool('lifeos_app', ['action' => 'open', 'page' => 'javascript:alert(1)'], $db, $config)['ok'], 'a page id cannot carry a URL');
$focus = assistant_run_tool('lifeos_app', ['action' => 'focus'], $db, $config);
check($focus['ok'] && str_contains($focus['result'], 'focus timer and started it'), 'a pomodoro starts by default');
check(assistant_ui_take() === [['type' => 'focus', 'mode' => 'focus', 'start' => true]], 'the focus action carries mode and start');
assistant_run_tool('lifeos_app', ['action' => 'focus', 'mode' => 'long', 'start' => false], $db, $config);
check(assistant_ui_take() === [['type' => 'focus', 'mode' => 'long', 'start' => false]], 'a long break can be prepared without starting');
check(!assistant_run_tool('lifeos_app', ['action' => 'focus', 'mode' => 'forever'], $db, $config)['ok'], 'an unknown timer mode is refused');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_ALL), 'lifeos_app', ['action' => 'open']), 'navigation never waits for approval');

assistant_run_tool('lifeos_notes', ['action' => 'create', 'title' => 'Ide skripsi', 'body' => 'Bab dua tentang metode survei'], $db, $config);
assistant_run_tool('lifeos_notes', ['action' => 'create', 'title' => 'Belanja', 'body' => 'telur, susu'], $db, $config);
$hits = assistant_run_tool('lifeos_notes', ['action' => 'search', 'query' => 'SKRIPSI'], $db, $config);
check($hits['ok'] && str_contains($hits['result'], 'Ide skripsi') && !str_contains($hits['result'], 'Belanja'), 'note search matches the title, ignoring case');
$bodyHit = assistant_run_tool('lifeos_notes', ['action' => 'search', 'query' => 'telur'], $db, $config);
check($bodyHit['ok'] && str_contains($bodyHit['result'], 'Belanja'), 'note search matches the body');
$none = assistant_run_tool('lifeos_notes', ['action' => 'search', 'query' => 'zzz-tidak-ada'], $db, $config);
check($none['ok'] && str_contains($none['result'], 'No note mentions'), 'an empty search says so');
check(!assistant_call_needs_approval($mode(ASSISTANT_APPROVAL_ALL), 'lifeos_notes', ['action' => 'search']), 'note search never prompts');
check(str_contains(assistant_runtime_prompt(['system_prompt' => 'x']), 'lifeos_app focus'), 'the prompt tells the model how to start a pomodoro');
check(str_contains(assistant_runtime_prompt(['system_prompt' => 'x']), 'moneyline query with period today'), 'the prompt tells the model how to read today\'s spending');


// Pomodoro commands are answered without a model and queue the browser action.
assistant_ui_take();
$pomo = assistant_preflight($db, $mainThread, $noJev, 'mulai pomodoro');
check($pomo['turn'] !== null && $pomo['turn']['status'] === 'done' && str_contains($pomo['turn']['reply'], 'pomodoro 25 menit'), 'mulai pomodoro is answered without a model');
check(assistant_ui_take() === [['type' => 'focus', 'mode' => 'focus', 'start' => true]], 'mulai pomodoro queues a focus start');
check($lastSource($mainThread) === 'shortcut', 'a rule-based shortcut is labelled shortcut');
$rest = assistant_preflight($db, $mainThread, $noJev, 'istirahat pendek');
check(assistant_ui_take() === [['type' => 'focus', 'mode' => 'short', 'start' => true]] && str_contains($rest['turn']['reply'], '5 menit'), 'a short break is queued as the short interval');
assistant_preflight($db, $mainThread, $noJev, 'istirahat panjang');
check(assistant_ui_take() === [['type' => 'focus', 'mode' => 'long', 'start' => true]], 'a long break is queued as the long interval');

// Jev finishes more than ledger entries: lists, note search, page moves, notes, goals and habits.
$jevTurn = fn (string $intent, string $text, array $extra = []) => assistant_preflight($db, $mainThread, $extra + ['typesafe_key' => 'ts-secret', 'confirm_mutations' => true, 'approval_mode' => ASSISTANT_APPROVAL_SMART, 'typesafe_http' => $jev($jevRead($intent))] + $opsConfig, $text);
$debtsTurn = $jevTurn('list_debts', 'siapa aja yang belum bayar gue');
check($debtsTurn['turn'] !== null && $lastSource($mainThread) === 'jev' && (str_contains($debtsTurn['turn']['reply'], 'utang') || str_contains($debtsTurn['turn']['reply'], 'Mereka')), 'open debts are listed by Jev (' . ($debtsTurn['turn']['reply'] ?? 'null') . ')');
$recTurn = $jevTurn('list_recurring', 'langganan gue apa aja');
check($recTurn['turn'] !== null && ($recTurn['turn']['reply'] !== ''), 'recurring bills are listed by Jev (' . ($recTurn['turn']['reply'] ?? 'null') . ')');
$noteHit = $jevTurn('search_notes', 'cari note tentang skripsi');
check($noteHit['turn'] !== null && str_contains($noteHit['turn']['reply'], 'Ide skripsi') && !str_contains($noteHit['turn']['reply'], 'Belanja'), 'a note search is answered by Jev (' . ($noteHit['turn']['reply'] ?? 'null') . ')');
$noteMiss = $jevTurn('search_notes', 'cari note tentang zzz-tidak-ada');
check($noteMiss['turn'] !== null && str_contains($noteMiss['turn']['reply'], 'Tidak ada note'), 'an empty note search says so');
check(jev_note_query('cari catatan tentang kopi?') === 'kopi' && jev_note_query('cariin note kopi dong') === 'kopi', 'the search text is pulled out of plain Indonesian');
assistant_ui_take();
$openTurn = $jevTurn('open_page', 'buka halaman notes');
check($openTurn['turn'] !== null && assistant_ui_take() === [['type' => 'open', 'page' => 'notes']], 'a page move is queued by Jev');
check($jevTurn('open_page', 'buka halaman')['turn'] === null && jev_page('pindah ke task atau notes') === null, 'no page, or two pages, goes to the model');
$focusTurn = $jevTurn('start_focus', 'gas fokus dulu');
check($focusTurn['turn'] !== null && assistant_ui_take() === [['type' => 'focus', 'mode' => 'focus', 'start' => true]], 'a focus start phrased freely is queued by Jev');
$breakTurn = $jevTurn('start_focus', 'mau rehat bentar');
check(assistant_ui_take() === [['type' => 'focus', 'mode' => 'short', 'start' => true]], 'a break phrased freely is the short interval');
$noteWrite = $jevTurn('create_note', 'catatin ke notes: ide bikin aplikasi resep');
check($noteWrite['turn'] !== null && str_contains($noteWrite['turn']['reply'], 'ide bikin aplikasi resep') && str_contains(assistant_run_tool('lifeos_notes', ['action' => 'search', 'query' => 'aplikasi resep'], $db, $config)['result'], 'ide bikin aplikasi resep'), 'a note is saved by Jev with the command words stripped (' . ($noteWrite['turn']['reply'] ?? 'null') . ')');
check($jevTurn('create_note', 'catat', ['approval_mode' => ASSISTANT_APPROVAL_SMART])['turn'] === null, 'a note with no content goes to the model');
check($jevTurn('create_note', 'catat ide lain', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null, 'Everything mode keeps note writes behind approval');
check(jev_strip_command('tolong bikinin goal baru: lari 5k') === 'lari 5k', 'goal and note command words are stripped');
$goalWrite = $jevTurn('create_goal', 'bikin goal belajar gitar');
check($goalWrite['turn'] !== null && str_contains($goalWrite['turn']['reply'], 'Belajar gitar'), 'a goal with only a title is created by Jev (' . ($goalWrite['turn']['reply'] ?? 'null') . ')');
$goalList = $jevTurn('list_goals', 'progres goals gue');
check($goalList['turn'] !== null && str_contains($goalList['turn']['reply'], 'Belajar gitar') && str_contains($goalList['turn']['reply'], '%'), 'Jev lists goal progress');
$notesList = $jevTurn('list_notes', 'catatan gue apa aja');
check($notesList['turn'] !== null && str_contains($notesList['turn']['reply'], 'Ide skripsi'), 'Jev lists visible notes');
check($jevTurn('list_goals', 'goal mana yang paling penting')['turn'] === null && $jevTurn('list_notes', 'catatan tentang skripsi')['turn'] === null, 'specific or analytical requests fall back to the model');
check($jevTurn('list_goals', 'goal gue apa aja', ['enabled_tools' => ['lifeos_notes']])['turn'] === null && $jevTurn('list_notes', 'catatan gue apa aja', ['enabled_tools' => ['lifeos_goals']])['turn'] === null, 'disabled tools cannot be bypassed by new Jev reads');
check($jevTurn('create_goal', 'bikin goal belajar gitar sampai desember')['turn'] === null, 'a goal with a deadline goes to the model');
$habitWrite = $jevTurn('mark_habit', 'udah reading hari ini');
check($habitWrite['turn'] !== null && str_contains($habitWrite['turn']['reply'], 'Reading'), 'a habit named in the message is ticked by Jev (' . ($habitWrite['turn']['reply'] ?? 'null') . ')');
check($jevTurn('mark_habit', 'udah olahraga')['turn'] === null && $jevTurn('mark_habit', 'reading belum')['turn'] === null, 'an unknown habit or an undo goes to the model');
$undoHabit = $jevTurn('undo_habit', 'batalin centang habit reading hari ini');
check($undoHabit['turn'] !== null && str_contains($undoHabit['turn']['reply'], 'dibatalkan') && $lastSource($mainThread) === 'jev', 'Jev undoes a named habit for today');
$todayHabits = json_decode(assistant_run_tool('lifeos_habits', ['action' => 'today'], $db, $config)['result'], true);
$readingHabit = array_values(array_filter($todayHabits['habits'], fn ($habit) => $habit['name'] === 'Reading'))[0] ?? null;
check($readingHabit !== null && !$readingHabit['done'], 'the habit is actually unchecked');
check($jevTurn('undo_habit', 'batalin centang habit reading kemarin')['turn'] === null && $jevTurn('undo_habit', 'batalin centang habit reading hari ini', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null && $jevTurn('undo_habit', 'batalin centang habit reading hari ini', ['enabled_tools' => ['lifeos_notes']])['turn'] === null, 'other dates, required approval and disabled tool fall back');
check($jevTurn('mark_habit', 'udah reading hari ini')['turn'] !== null, 'restore habit for subsequent checks');
check(str_contains(assistant_preflight_hint(['intent' => 'search_notes', 'confidence' => 0.9, 'transaction' => 0.1, 'risk' => 0.0, 'category' => null]), 'suggested_tool=lifeos_notes'), 'a note search that Jev cannot finish still hints the right tool');

// Tasks, summaries, schedules, packages and recent entries.
seed_state('kanban_boards_v1', ['boards' => [['id' => 'b1', 'name' => 'Main', 'columns' => [['id' => 'c1', 'name' => 'To do', 'cards' => [['id' => 'k1', 'title' => 'Bayar listrik', 'dueDate' => '2020-01-01', 'priority' => 'medium']]], ['id' => 'c2', 'name' => 'Done', 'cards' => []]]]], 'activeBoardId' => 'b1']);
$today = api_today();
check(jev_take_date('bayar listrik besok') === [(new DateTimeImmutable($today))->modify('+1 day')->format('Y-m-d'), 'bayar listrik'], 'besok is resolved and removed from the text');
check(jev_take_date('rapat 2026-12-01 pagi')[0] === '2026-12-01' && jev_take_date('lusa')[0] === (new DateTimeImmutable($today))->modify('+2 days')->format('Y-m-d') && jev_take_date('tanpa tanggal')[0] === null, 'ISO dates, lusa and no date are read');
$monday = jev_take_date('hari senin')[0];
check($monday !== null && (int) (new DateTimeImmutable($monday))->format('N') === 1 && $monday > $today, 'a weekday means the next one');
check(jev_take_time('bayar jam 15.30') === ['15:30', 'bayar'], 'a clock time is read and removed');
$tasksTurn = $jevTurn('list_tasks', 'task gue apa aja');
check($tasksTurn['turn'] !== null && str_contains($tasksTurn['turn']['reply'], 'Bayar listrik') && str_contains($tasksTurn['turn']['reply'], 'telat'), 'open tasks are listed with the late ones marked (' . ($tasksTurn['turn']['reply'] ?? 'null') . ')');
$lateTurn = $jevTurn('list_tasks', 'ada yang telat ga');
check($lateTurn['turn'] !== null && str_starts_with($lateTurn['turn']['reply'], 'Task yang telat (1)'), 'the late filter works');
$tomorrowTasks = $jevTurn('list_tasks', 'task besok');
check($tomorrowTasks['turn'] !== null && str_contains($tomorrowTasks['turn']['reply'], (new DateTimeImmutable($today))->modify('+1 day')->format('Y-m-d')) && !str_contains($tomorrowTasks['turn']['reply'], 'Bayar listrik'), 'task list filters a requested date');
check($jevTurn('list_tasks', 'task minggu depan')['turn'] === null && $jevTurn('complete_task', 'bayar listrik belum selesai')['turn'] === null, 'date ranges and negated task completion fall back');
$sumTurn = $jevTurn('daily_summary', 'ada apa aja hari ini');
check($sumTurn['turn'] !== null && str_starts_with($sumTurn['turn']['reply'], 'Hari ini:') && str_contains($sumTurn['turn']['reply'], 'Habit:'), 'the day summary is answered by Jev (' . ($sumTurn['turn']['reply'] ?? 'null') . ')');
$habitTurn = $jevTurn('list_habits', 'habit gue hari ini gimana');
check($habitTurn['turn'] !== null && str_contains($habitTurn['turn']['reply'], 'Reading'), 'habits for today are listed');
$taskWrite = $jevTurn('create_task', 'tolong ingetin gue bayar wifi besok jam 15.30');
check($taskWrite['turn'] !== null && str_contains($taskWrite['turn']['reply'], 'Bayar wifi') && str_contains($taskWrite['turn']['reply'], '15:30'), 'a reminder becomes a task with a due date and time (' . ($taskWrite['turn']['reply'] ?? 'null') . ')');
$created = json_decode(assistant_run_tool('lifeos_tasks', ['action' => 'list'], $db, $config)['result'], true);
$wifi = array_values(array_filter($created, fn ($task) => $task['title'] === 'Bayar wifi'))[0] ?? null;
check($wifi !== null && $wifi['column_id'] === 'c1' && $wifi['due_date'] === (new DateTimeImmutable($today))->modify('+1 day')->format('Y-m-d') && $wifi['due_time'] === '15:30' && $wifi['description'] === '', 'the task landed in the first open column with its date and time');
check(str_contains($taskWrite['turn']['reply'], 'diaktifkan') && str_contains($taskWrite['turn']['reply'], 'LifeOS harus terbuka'), 'reply explains browser notification conditions');
foreach (['ingetin bayar wifi jam 15.30', 'ingetin bayar wifi besok jam 25:00', 'ingetin bayar wifi besok jam 15:300', 'ingetin bayar wifi besok jam 10-11', 'ingetin bayar wifi besok jam 3 sore'] as $ambiguous) check($jevTurn('create_task', $ambiguous)['turn'] === null, 'ambiguous or invalid time falls back: ' . $ambiguous);
$modelTask = assistant_run_tool('lifeos_tasks', ['action' => 'create', 'source' => 'kanban', 'board_id' => 'b1', 'column_id' => 'c1', 'title' => 'Model timed task', 'due_date' => $today, 'due_time' => '08:30'], $db, $config);
check($modelTask['ok'] && json_decode($modelTask['result'], true)['due_time'] === '08:30', 'model tool creates a timed card through the same API');
check($jevTurn('create_task', 'ingetin gue', ['approval_mode' => ASSISTANT_APPROVAL_SMART])['turn'] === null && $jevTurn('create_task', 'ingetin gue rapat jam 10 sampai 11')['turn'] === null && $jevTurn('create_task', 'ingetin bayar wifi', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null, 'an empty task, a time range, or Everything mode goes to the model');
$doneTurn = $jevTurn('complete_task', 'bayar wifi udah selesai');
check($doneTurn['turn'] !== null && str_contains($doneTurn['turn']['reply'], 'Bayar wifi'), 'a named open task is completed (' . ($doneTurn['turn']['reply'] ?? 'null') . ')');
check($jevTurn('complete_task', 'yang itu udah selesai')['turn'] === null, 'a vague completion goes to the model');
check(jev_schedule_parts('meeting tim jam 10 sampai 11 besok') !== null && jev_schedule_parts('meeting tim jam 10 sampai 11 besok')['start_time'] === '10:00' && jev_schedule_parts('meeting tim jam 10 sampai 11 besok')['title'] === 'Meeting tim', 'a schedule is split into title, date and both times');
check(jev_schedule_parts('meeting jam 10 besok') === null && jev_schedule_parts('meeting jam 3 sampai 4 besok') === null && jev_schedule_parts('meeting jam 10 sampai 11') === null && jev_schedule_parts('liburan 2-3 hari besok') === null, 'one time, an ambiguous hour, no date or no clock go to the model');
$opsCalls = [];
$schedTurn = $jevTurn('create_schedule', 'kuliah jam 13.00-15.00 2026-11-02');
check($schedTurn['turn'] !== null && str_starts_with($schedTurn['turn']['reply'], 'Jadwal tersimpan: Kuliah, 2026-11-02 13:00–15:00'), 'a clear schedule is saved by Jev (' . ($schedTurn['turn']['reply'] ?? 'null') . ')');
$listSched = $jevTurn('list_schedule', 'jadwal 2026-10-31 apa');
check($listSched['turn'] !== null && str_contains($listSched['turn']['reply'], 'Meeting tim'), 'the schedule for a day is listed (' . ($listSched['turn']['reply'] ?? 'null') . ')');
$pkgList = $jevTurn('check_package', 'paket apa aja yang lagi jalan');
check($pkgList['turn'] !== null && (str_starts_with($pkgList['turn']['reply'], 'Paket yang dipantau') || $pkgList['turn']['reply'] === 'Tidak ada paket yang sedang dipantau.'), 'tracked packages are listed (' . ($pkgList['turn']['reply'] ?? 'null') . ')');
$recent = $jevTurn('recent_transactions', '3 transaksi terakhir', $ledgerConfig);
check($recent['turn'] !== null && preg_match('/^\d transaksi terakhir:/', $recent['turn']['reply']) === 1 && str_contains($recent['turn']['reply'], 'Kopi'), 'recent entries are listed (' . ($recent['turn']['reply'] ?? 'null') . ')');

// Balance corrections and transfers: money intents sit at risk 2, which Jev may finish when the tool does not need a click.
$moneyRead = function (string $intent, float $risk = 2.0) use ($jevRead) { $read = $jevRead($intent); $read['risk']['score'] = $risk; return $read; };
$moneyTurn = fn (string $intent, string $text, array $extra = [], float $risk = 2.0) => assistant_preflight($db, $mainThread, $extra + ['typesafe_key' => 'ts-secret', 'confirm_mutations' => true, 'approval_mode' => ASSISTANT_APPROVAL_SMART, 'typesafe_http' => $jev($moneyRead($intent, $risk))] + $ledgerConfig, $text);
$ledgerCalls = [];
$fixTurn = $moneyTurn('reconcile_balance', 'benerin saldo jago 980');
check($fixTurn['turn'] !== null && str_starts_with($fixTurn['turn']['reply'], 'Saldo Jago dibenerin ke Rp980.000 (dari ') && $lastSource($mainThread) === 'jev', 'a balance correction is done by Jev (' . ($fixTurn['turn']['reply'] ?? 'null') . ')');
$adjustRows = array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages')));
check(count($adjustRows) === 1 && $adjustRows[0]['body']['properties']['Category']['select']['name'] === 'Penyesuaian', 'it wrote exactly one adjustment row');
check($moneyTurn('reconcile_balance', 'benerin saldo 980')['turn'] === null && $moneyTurn('reconcile_balance', 'benerin saldo jago dan bca 980')['turn'] === null && $moneyTurn('reconcile_balance', 'benerin saldo jago')['turn'] === null, 'no wallet, two wallets or no number go to the model');
check($moneyTurn('reconcile_balance', 'benerin saldo jago 980', [], 2.6)['turn'] === null && $moneyTurn('reconcile_balance', 'benerin saldo jago 980', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null, 'a risk above two, or Everything mode, keeps the correction with the model');
$ledgerCalls = [];
$sameTurn = $moneyTurn('reconcile_balance', 'benerin saldo dana 5rb');
check($sameTurn['turn'] !== null && str_contains($sameTurn['turn']['reply'], 'sudah sama') && array_values(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages'))) === [], 'a balance that already matches changes nothing');
$ledgerCalls = [];
$tfTurn = $moneyTurn('transfer_money', 'transfer jago ke dana 100rb admin 2500');
check($tfTurn['turn'] !== null && $tfTurn['turn']['reply'] === 'Transfer tercatat: Jago ke Dana Rp100.000, biaya admin Rp2.500.' && $lastSource($mainThread) === 'jev', 'a transfer with an admin fee is done by Jev (' . ($tfTurn['turn']['reply'] ?? 'null') . ')');
check(count(array_filter($ledgerCalls, fn ($call) => $call['method'] === 'POST' && str_ends_with($call['url'], '/pages'))) === 3, 'it wrote the out row, the in row and the fee row');
$backwards = $moneyTurn('transfer_money', 'masukin ke dana dari jago 50rb');
check($backwards['turn'] !== null && str_contains($backwards['turn']['reply'], 'Jago ke Dana Rp50.000'), 'ke X dari Y sends from Y (' . ($backwards['turn']['reply'] ?? 'null') . ')');
check($moneyTurn('transfer_money', 'transfer jago 100rb')['turn'] === null && $moneyTurn('transfer_money', 'transfer jago ke dana')['turn'] === null && $moneyTurn('transfer_money', 'transfer jago ke dana 100rb', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null, 'one wallet, no amount or Everything mode go to the model');
check(array_map('mb_strtolower', jev_wallets_in('dari sea bank ke bca')) === ['seabank', 'bca'], 'wallet names are found in the order written');

// The /dev page is drawn from the catalog, so the catalog has to match the code.
$criteria = preflight_questions()['intent']['criteria'];
check(array_diff(array_keys(JEV_CATALOG), array_keys($criteria)) === [], 'every catalogued intent is one Jev is asked about');
foreach (JEV_CATALOG as $intent => $entry) {
    check(in_array($entry['kind'], ['read', 'write', 'money'], true) && $entry['title'] !== '' && $entry['does'] !== '' && $entry['examples'] !== [] && $entry['llm'] !== '', 'catalog entry ' . $intent . ' is complete');
    try {
        jev_direct_turn($db, $mainThread, $opsConfig + ['approval_mode' => ASSISTANT_APPROVAL_SMART], 'zzz', ['intent' => $intent, 'confidence' => 0.99, 'risk' => 0.0, 'transaction' => 0.0, 'category' => null]);
        $handled = true;
    } catch (UnhandledMatchError) {
        $handled = false;
    }
    check($handled, 'the dispatcher has a handler for ' . $intent);
}
$view = jev_catalog_view(['typesafe_key' => 'k']);
check($view['ready'] === true && $view['count'] === count(JEV_CATALOG) && $view['thresholds']['intent'] === 0.8 && array_sum(array_map(fn ($group) => count($group['entries']), $view['groups'])) === count(JEV_CATALOG), 'the page data carries every entry and the real thresholds');
check(jev_catalog_view([])['ready'] === false, 'the page says Jev is off when no key is set');
$exampleIntents = [];
foreach (['check_balance' => 'duit gue masih berapa di semua dompet', 'list_tasks' => 'task gue apa aja', 'daily_summary' => 'ada apa aja hari ini'] as $intent => $example) $exampleIntents[$intent] = in_array($example, JEV_CATALOG[$intent]['examples'], true);
check(!in_array(false, $exampleIntents, true), 'catalog examples include the phrases the tests prove');

// The name Jev and the model use for the user.
$db->exec("DELETE FROM app_state WHERE state_key = '" . ASSISTANT_ADDRESS_KEY . "'");
check(assistant_address($db) === 'Sir Re', 'the default name is Sir Re');
assistant_set_address($db, 'Bos Edi');
check(assistant_address($db) === 'Bos Edi', 'a saved name is used');
assistant_set_address($db, '');
check(assistant_address($db) === '', 'a name saved empty means no nickname');
check(assistant_address_clean("  Pak   D'Edi ") === "Pak D'Edi" && assistant_address_clean('') === '' && assistant_address_clean("Sir\nRe") === 'Sir Re', 'spaces and newlines are collapsed and an empty name is allowed');
foreach ([str_repeat('a', 41), 'Sir "Re"', "Sir\x07Re", 'Sir `Re`', 'Sir <Re>', 'Sir \\Re'] as $bad) {
    $threw = false;
    try { assistant_address_clean($bad); } catch (ApiException) { $threw = true; }
    check($threw, 'a name that could break the instructions is refused: ' . json_encode($bad));
}
check(str_contains(assistant_runtime_prompt(['system_prompt' => 'x', 'address' => 'Bos Edi']), 'Address the user as "Bos Edi"'), 'the model is told what to call the user');
check(!str_contains(assistant_runtime_prompt(['system_prompt' => 'x', 'address' => '']), 'Address the user') && !str_contains(assistant_runtime_prompt(['system_prompt' => 'x']), 'Address the user'), 'no name, no instruction');
assistant_set_address($db, 'Sir Re');
assistant_ui_take();
$greeted = assistant_preflight($db, $mainThread, $noJev, 'mulai pomodoro');
check($greeted['turn']['reply'] === 'Siap, Sir Re. Membuka Focus dan memulai pomodoro 25 menit.' && $lastSource($mainThread) === 'shortcut', 'a one-line Jev reply starts with the name (' . $greeted['turn']['reply'] . ')');
$greetedList = assistant_preflight($db, $mainThread, $ledgerConfig, 'saldo');
check($greetedList['turn'] !== null && str_starts_with($greetedList['turn']['reply'], "Siap, Sir Re:\nSaldo tercatat"), 'a list reply gets the name on its own line');
check(jev_address_reply('Tersimpan.', 'Bos') === 'Siap, Bos. Tersimpan.', 'the name is added in front');
$view = assistant_save_settings($db, ['address' => '  Bos   Edi ']);
check($view['address'] === 'Bos Edi' && $view['addressDefault'] === 'Sir Re', 'settings save and return the name');
$view = assistant_save_settings($db, ['provider' => '', 'model' => '']);
check($view['address'] === 'Bos Edi', 'saving without the field keeps the name');
$view = assistant_save_settings($db, ['address' => '']);
check($view['address'] === '', 'saving it empty turns the nickname off');

// Debts, bills and packages: every word has to be explained, or the model decides.
$debtTurn = fn (string $text, array $extra = []) => $jevTurn('manage_debt', $text, $extra);
$owed = $debtTurn('andi utang gw 50rb jago');
check($owed['turn'] !== null && $owed['turn']['reply'] === 'Piutang dicatat: Andi utang Rp50.000 ke kamu. Saldo Jago berkurang.' && $lastSource($mainThread) === 'jev', 'someone owing you is recorded by Jev (' . ($owed['turn']['reply'] ?? 'null') . ')');
$lent = $debtTurn('gw talangin budi 30rb cash');
check($lent['turn'] !== null && $lent['turn']['reply'] === 'Piutang dicatat: Budi utang Rp30.000 ke kamu. Saldo Cash berkurang.', 'covering someone is a debt, never an expense (' . ($lent['turn']['reply'] ?? 'null') . ')');
$borrowed = $debtTurn('gw minjem ke dian 200rb jago');
check($borrowed['turn'] !== null && $borrowed['turn']['reply'] === 'Utang dicatat: kamu utang Rp200.000 ke Dian. Saldo Jago bertambah.', 'borrowing is recorded the other way (' . ($borrowed['turn']['reply'] ?? 'null') . ')');
$partial = $debtTurn('andi bayar 20rb jago');
check($partial['turn'] !== null && $partial['turn']['reply'] === 'Pembayaran dicatat: Andi bayar Rp20.000 lewat Jago. Sisa Rp30.000.', 'a part payment leaves the rest open (' . ($partial['turn']['reply'] ?? 'null') . ')');
$settled = $debtTurn('andi lunas jago');
check($settled['turn'] !== null && str_contains($settled['turn']['reply'], 'Sudah lunas.'), 'no amount settles everything (' . ($settled['turn']['reply'] ?? 'null') . ')');
$payOut = $debtTurn('gw bayar utang ke dian 100rb jago');
check($payOut['turn'] !== null && str_starts_with($payOut['turn']['reply'], 'Pembayaran dicatat: kamu bayar ke Dian Rp100.000'), 'paying a debt you owe is recorded (' . ($payOut['turn']['reply'] ?? 'null') . ')');
check($debtTurn('andi utang gw 50rb')['turn'] === null && $debtTurn('gw talangin budi cash')['turn'] === null && $debtTurn('andi utang gw 50rb jago buat makan bareng')['turn'] === null && $debtTurn('gw bayar parkir 2rb cash')['turn'] === null && $debtTurn('andi utang gw 50rb jago dan bca')['turn'] === null, 'no wallet, no amount, leftover words, a non-person or two wallets go to the model');
check($debtTurn('nobody bayar 5rb jago')['turn'] !== null && str_contains($debtTurn('nobody bayar 5rb jago')['turn']['reply'], 'Tidak ada utang terbuka untuk Nobody'), 'a payment with nothing open says so');
check($debtTurn('andi utang gw 50rb jago', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null, 'Everything mode keeps debts behind approval');
$pkgAdd = $jevTurn('track_package', 'track paket JX1234567890 jnt sepatu');
check($pkgAdd['turn'] !== null && str_starts_with($pkgAdd['turn']['reply'], 'Paket dipantau: sepatu (') && str_contains($pkgAdd['turn']['reply'], 'JX1234567890'), 'a package is tracked with its courier and item (' . ($pkgAdd['turn']['reply'] ?? 'null') . ')');
check(str_contains($jevTurn('track_package', 'pantau resi JX1234567890 jnt')['turn']['reply'] ?? '', 'sudah dipantau'), 'tracking the same resi twice says so');
check($jevTurn('track_package', 'track paket JX9999999999 sepatu')['turn'] === null && $jevTurn('track_package', 'track paket sepatu jnt')['turn'] === null, 'no courier or no resi goes to the model');
$pkgDone = $jevTurn('track_package', 'hapus resi JX1234567890');
check($pkgDone['turn'] !== null && str_contains($pkgDone['turn']['reply'], 'tidak dipantau lagi'), 'a resi can be dropped (' . ($pkgDone['turn']['reply'] ?? 'null') . ')');
check($jevTurn('track_package', 'paket apa aja yang lagi jalan')['turn'] !== null, 'a list asked through the tracking intent is answered');

// A debt payment that Jev reads as an expense is still never written as spending.
$ledgerCalls = [];
$mislabelled = $jevTurn('record_expense', 'zed bayar 5rb jago');
check($mislabelled['turn'] !== null && str_contains($mislabelled['turn']['reply'], 'Tidak ada utang terbuka untuk Zed') && $pageWrites() === [], 'a debt payment labelled as an expense is handled as a debt (' . ($mislabelled['turn']['reply'] ?? 'null') . ')');
check($jevTurn('record_expense', 'zed bayar 5rb jago', ['approval_mode' => ASSISTANT_APPROVAL_ALL])['turn'] === null && $pageWrites() === [], 'in Everything mode it goes to the model and still writes nothing');
check(jev_debt_parse('andi utang gw 50rb jago') === ['action' => 'add', 'direction' => 'owed_to_me', 'person' => 'Andi', 'wallet' => 'Jago', 'amount' => 50000] && jev_debt_parse('20 beli kopken jago') === null && jev_debt_parse('beli bayar parkir 2rb cash') === null, 'only a full debt sentence parses as a debt');

// A network blink must not decide who answers.
$blinks = 0;
$flaky = function (string $method, string $url, array $headers, ?string $body) use (&$blinks, $jev, $jevRead) {
    if (++$blinks === 1) throw new TypesafeException('Could not reach Typesafe AI.');
    return $jev($jevRead('query_expense'))($method, $url, $headers, $body);
};
$retried = assistant_preflight($db, $mainThread, ['typesafe_key' => 'ts-secret', 'confirm_mutations' => true, 'approval_mode' => ASSISTANT_APPROVAL_SMART, 'typesafe_http' => $flaky] + $ledgerConfig, 'hari ini keluar berapa');
check($blinks === 2 && $retried['turn'] !== null && str_starts_with($retried['turn']['reply'], 'Pengeluaran hari ini') && $lastSource($mainThread) === 'jev', 'one network blink is retried and Jev still answers');
$down = fn () => throw new TypesafeException('Could not reach Typesafe AI.');
$fallback = assistant_preflight($db, $mainThread, ['typesafe_key' => 'ts-secret', 'confirm_mutations' => true, 'approval_mode' => ASSISTANT_APPROVAL_SMART, 'typesafe_http' => $down] + $ledgerConfig, 'hari ini ke luar berapa');
check($fallback['turn'] !== null && str_starts_with($fallback['turn']['reply'], 'Pengeluaran hari ini') && $lastSource($mainThread) === 'shortcut', 'with Jev down a plain spending question is answered by rule and labelled Instant');
$noKeyFallback = assistant_preflight($db, $mainThread, ['typesafe_key' => ''] + $ledgerConfig, 'hari ini keluar berapa');
check($noKeyFallback['turn'] !== null && $lastSource($mainThread) === 'shortcut', 'the same without a Typesafe key');
check(assistant_preflight($db, $mainThread, ['typesafe_key' => '', 'approval_mode' => ASSISTANT_APPROVAL_SMART] + $ledgerConfig, 'hari ini keluar 20rb')['turn'] === null && assistant_preflight($db, $mainThread, ['typesafe_key' => ''] + $ledgerConfig, 'lagi boros ga bulan ini berapa')['turn'] === null, 'a message with a number, or a judgement, still goes to the model');
$rejected = 0;
$badKey = function () use (&$rejected) { $rejected++; throw new TypesafeException('Typesafe AI rejected the API key.'); };
assistant_preflight($db, $mainThread, ['typesafe_key' => 'ts-secret', 'typesafe_http' => $badKey] + $ledgerConfig, 'apa kabar');
check($rejected === 1, 'a rejected key is not retried');

echo "\nassistant_test: {$checks} checks passed\n";
