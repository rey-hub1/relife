<?php

declare(strict_types=1);

require_once __DIR__ . '/notion_client.php';
require_once __DIR__ . '/assistant.php';

/**
 * Shared plumbing for the LifeOS apps that talk to Notion (Notepad ↔ Notes Database,
 * Task ↔ Task Database).
 *
 * Deliberately small: it resolves the connection and the two data sources, nothing
 * more. Each app owns its own endpoint and mapping, so the two features stay
 * independent.
 *
 * Data source resolution order:
 *   1. LIFEOS_NOTION_NOTES_DS / LIFEOS_NOTION_TASKS_DS / LIFEOS_NOTION_HABITS_DS
 *      (environment), then the same keys in config.php — pin the ids when you know them.
 *   2. Otherwise searched by database title once per request and cached.
 * Notion renamed databases to "data sources" in API version 2025-09-03; a data source
 * id is what the query/create calls take.
 */
const NOTION_APP_SOURCES = [
    'notes' => ['config_key' => 'notion_notes_data_source', 'env' => 'LIFEOS_NOTION_NOTES_DS', 'title' => 'Notes Database'],
    'tasks' => ['config_key' => 'notion_tasks_data_source', 'env' => 'LIFEOS_NOTION_TASKS_DS', 'title' => 'Task Database'],
    'moneyline' => ['config_key' => 'notion_moneyline_data_source', 'env' => 'LIFEOS_NOTION_MONEYLINE_DS', 'title' => 'MoneyLine'],
    // Habit tasks normally go to the Task page's own database (see habit_notion_data_source). This is only used when an id is pinned,
    // and tasks are written without asking, so should the id ever be missing only an exact title will do.
    'habits' => ['config_key' => 'notion_habits_data_source', 'env' => 'LIFEOS_NOTION_HABITS_DS', 'title' => 'Task Database', 'exact' => true],
];

/** Cached per request and account (a job serves several): the id lookup costs a Notion call. */
function notion_app_data_source_id(NotionClient $client, string $kind): string
{
    static $cache = [];
    $slot = $kind . '#' . life_os_user_id();
    if (isset($cache[$slot])) return $cache[$slot];
    $source = NOTION_APP_SOURCES[$kind] ?? null;
    if ($source === null) throw new ApiException(422, 'validation_error', 'Unknown Notion source: ' . $kind);

    $configured = trim((string) life_os_setting($source['config_key'], $source['env'], ''));
    if ($configured !== '') {
        if (!preg_match('/^[0-9a-fA-F-]{32,36}$/D', $configured)) {
            throw new ApiException(500, 'notion_source_invalid', 'The configured Notion data source id for ' . $kind . ' is not a valid id.');
        }
        return $cache[$slot] = $configured;
    }

    $matches = $client->search($source['title'], 'data_source', 20);
    $exact = null;
    foreach ($matches as $item) {
        if (notion_result_title($item) === $source['title']) { $exact = $item; break; }
    }
    $chosen = $exact ?? (($source['exact'] ?? false) ? null : ($matches[0] ?? null));
    if ($chosen === null || !is_string($chosen['id'] ?? null)) {
        throw new ApiException(
            404,
            'notion_source_missing',
            'Notion has no data source named "' . $source['title'] . '", or the integration cannot see it. Share the database with your integration, or pin its id with ' . $source['env'] . '.'
        );
    }
    return $cache[$slot] = (string) $chosen['id'];
}

/**
 * A ready client, or an ApiException explaining what to fix. The token lives in the
 * assistant settings, which is the single place Notion credentials are stored.
 */
function notion_app_client(PDO $db): NotionClient
{
    $config = assistant_config($db);
    $token = (string) ($config['notion_token'] ?? '');
    if ($token === '') {
        throw new ApiException(409, 'notion_not_configured', 'Notion is not connected. Add an integration token in Settings → Assistant.');
    }
    return new NotionClient($token, (string) ($config['notion_version'] ?? NOTION_DEFAULT_VERSION));
}

/** Resolved once, so a page listing both sources does not search twice. */
function notion_app_sources(PDO $db): array
{
    $client = notion_app_client($db);
    return [
        'client' => $client,
        'notes' => notion_app_data_source_id($client, 'notes'),
        'tasks' => notion_app_data_source_id($client, 'tasks'),
    ];
}

/** Notion's rich-text array for plain text; used by both feature endpoints. */
function notion_app_rich_text(string $text): array
{
    $text = mb_substr($text, 0, 1900);
    return [['type' => 'text', 'text' => ['content' => $text]]];
}

/** A paragraph block holding *text*, for page bodies. */
function notion_app_paragraph(string $text): array
{
    return ['object' => 'block', 'type' => 'paragraph', 'paragraph' => ['rich_text' => notion_app_rich_text($text)]];
}

/** ISO date (or null) as Notion expects it. */
function notion_app_date(mixed $value): ?array
{
    if (!is_string($value) || trim($value) === '') return null;
    $date = api_date($value, 'date');
    return $date === null ? null : ['start' => $date];
}
