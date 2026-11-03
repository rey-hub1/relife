<?php

declare(strict_types=1);

require_once __DIR__ . '/notion_app.php';
require_once __DIR__ . '/api_response.php';

/**
 * The Task app's view of the user's Notion "Task Database".
 *
 * The database has exactly these properties: Name (title), Done (checkbox),
 * Due Date (date), Date (date), Tipe (select) and a read-only Created time. There is
 * no priority or notes property, so the app keeps those local-only rather than
 * inventing a column that would not round-trip.
 *
 * Notion returns dates with a time and an offset ("2026-10-16T00:00:00.000+07:00");
 * everything here normalises to a plain YYYY-MM-DD so the UI can compare strings.
 */

const TASK_NOTION_TITLE_MAX = 300;
const TASK_NOTION_PAGE_SIZE = 100;
const TASK_NOTION_TIPE_MAX = 100;
/** The Tipe habit tasks carry (see lib/habit_notion.php). Only today's and later ones are listed: the list is the newest tasks, and a task a day per habit would bury the rest. */
const TASK_NOTION_HABIT_TIPE = 'Habit';

/** Only the tasks source: resolving notes here would be a needless Notion call. */
function task_notion_source(PDO $db): array
{
    $client = notion_app_client($db);
    return ['client' => $client, 'dataSourceId' => notion_app_data_source_id($client, 'tasks')];
}

function task_notion_guard(callable $action): mixed
{
    try {
        return $action();
    } catch (NotionException $error) {
        throw new ApiException(502, 'notion_failed', $error->getMessage());
    }
}

/** "2026-10-16T00:00:00.000+07:00" -> "2026-10-16"; anything unusable -> null. */
function task_notion_day(mixed $date): ?string
{
    if (!is_array($date)) return null;
    $start = $date['start'] ?? null;
    if (!is_string($start) || $start === '') return null;
    if (preg_match('/^\d{4}-\d{2}-\d{2}/', $start, $match) === 1) return $match[0];
    return null;
}

function task_notion_rich_text(mixed $rich): string
{
    if (!is_array($rich)) return '';
    $text = '';
    foreach ($rich as $span) if (is_array($span)) $text .= (string) ($span['plain_text'] ?? '');
    return trim($text);
}

/** Notion page -> the row shape the Task app renders. */
function task_notion_row(array $page): array
{
    $title = '';
    $done = false;
    $due = null;
    $date = null;
    $tipe = null;
    foreach ((array) ($page['properties'] ?? []) as $name => $property) {
        if (!is_array($property)) continue;
        $type = (string) ($property['type'] ?? '');
        if (($name === 'Name' || $type === 'title') && $title === '') $title = task_notion_rich_text($property['title'] ?? null);
        elseif ($name === 'Done' || $type === 'checkbox') $done = ($property['checkbox'] ?? false) === true;
        elseif ($name === 'Due Date' || ($type === 'date' && $name === 'Due Date')) $due = task_notion_day($property['date'] ?? null);
        elseif ($name === 'Date') $date = task_notion_day($property['date'] ?? null);
        elseif ($name === 'Tipe' && $type === 'select') {
            $value = $property['select'] ?? null;
            $tipe = is_array($value) ? (string) ($value['name'] ?? '') : null;
            if ($tipe === '') $tipe = null;
        }
    }
    return [
        'id' => (string) ($page['id'] ?? ''),
        'title' => $title,
        'done' => $done,
        'dueDate' => $due,
        'date' => $date,
        'tipe' => $tipe,
        'url' => (string) ($page['url'] ?? ''),
        'createdTime' => is_string($page['created_time'] ?? null) ? $page['created_time'] : null,
    ];
}

/** @return array{dataSourceId:string, tasks:list<array<string,mixed>>, hasMore:bool} */
function task_notion_list(NotionClient $client, string $dataSourceId, int $limit = TASK_NOTION_PAGE_SIZE): array
{
    $limit = max(1, min($limit, TASK_NOTION_PAGE_SIZE));
    $sorts = [['timestamp' => 'created_time', 'direction' => 'descending']];
    $filter = ['or' => [
        ['property' => 'Tipe', 'select' => ['does_not_equal' => TASK_NOTION_HABIT_TIPE]],
        ['property' => 'Due Date', 'date' => ['on_or_after' => api_today()]],
    ]];
    try {
        $response = task_notion_guard(fn () => $client->queryDataSource($dataSourceId, $filter, $sorts, $limit));
    } catch (ApiException) {
        // A database without the Tipe or Due Date columns cannot be filtered; show everything.
        $response = task_notion_guard(fn () => $client->queryDataSource($dataSourceId, [], $sorts, $limit));
    }
    $tasks = [];
    foreach (($response['results'] ?? []) as $page) if (is_array($page)) $tasks[] = task_notion_row($page);
    return ['dataSourceId' => $dataSourceId, 'tasks' => $tasks, 'hasMore' => !empty($response['has_more'])];
}

function task_notion_id(mixed $value): string
{
    $id = is_string($value) ? trim($value) : '';
    // Notion ids are UUIDs with or without dashes.
    if (!preg_match('/^[0-9a-fA-F-]{32,36}$/D', $id)) throw new ApiException(422, 'validation_error', 'A valid Notion task id is required.');
    return $id;
}

function task_notion_title(mixed $value): string
{
    $title = api_text($value, 'title', TASK_NOTION_TITLE_MAX, true);
    if ($title === '') throw new ApiException(422, 'validation_error', 'title is required.');
    return $title;
}

/** @return array<string,mixed> the created row, shaped like a list entry */
function task_notion_create(NotionClient $client, string $dataSourceId, array $body): array
{
    $title = task_notion_title($body['title'] ?? null);
    $properties = ['Name' => ['title' => notion_app_rich_text($title)]];
    if (array_key_exists('dueDate', $body)) {
        $properties['Due Date'] = ['date' => notion_app_date($body['dueDate'])];
    }
    if (array_key_exists('tipe', $body) && is_string($body['tipe']) && trim($body['tipe']) !== '') {
        $properties['Tipe'] = ['select' => ['name' => api_text($body['tipe'], 'tipe', TASK_NOTION_TIPE_MAX, true)]];
    }
    $page = task_notion_guard(fn () => $client->createPage($dataSourceId, $properties, true));
    return task_notion_row($page);
}

/**
 * Patches only the fields that were sent. `dueDate: null` clears the date, which is a
 * different intent from omitting the key entirely.
 *
 * @return array<string,mixed> the updated row
 */
function task_notion_update(NotionClient $client, array $body): array
{
    $id = task_notion_id($body['id'] ?? null);
    $properties = [];
    if (array_key_exists('title', $body)) {
        $properties['Name'] = ['title' => notion_app_rich_text(task_notion_title($body['title']))];
    }
    if (array_key_exists('done', $body)) {
        $properties['Done'] = ['checkbox' => api_bool($body['done'], 'done')];
    }
    if (array_key_exists('dueDate', $body)) {
        $properties['Due Date'] = ['date' => notion_app_date($body['dueDate'])];
    }
    if (array_key_exists('date', $body)) {
        $properties['Date'] = ['date' => notion_app_date($body['date'])];
    }
    if (array_key_exists('tipe', $body)) {
        $tipe = $body['tipe'];
        $properties['Tipe'] = ['select' => is_string($tipe) && trim($tipe) !== ''
            ? ['name' => api_text($tipe, 'tipe', TASK_NOTION_TIPE_MAX, true)]
            : null];
    }
    if ($properties === []) throw new ApiException(422, 'validation_error', 'Send at least one field to update.');

    $page = task_notion_guard(fn () => $client->updatePage($id, $properties));
    if (($page['id'] ?? '') === '') $page['id'] = $id;
    return task_notion_row($page);
}

/** Notion cannot destroy a row: this sends the page to the trash, where it can be restored. */
function task_notion_delete(NotionClient $client, array $body): array
{
    $id = task_notion_id($body['id'] ?? null);
    $page = task_notion_guard(fn () => $client->call('PATCH', '/pages/' . rawurlencode($id), ['in_trash' => true]));
    return ['id' => $id, 'trashed' => true, 'url' => (string) ($page['url'] ?? '')];
}

/** The select options Notion already knows, so the UI offers real values. */
function task_notion_tipe_options(NotionClient $client, string $dataSourceId): array
{
    $source = task_notion_guard(fn () => $client->call('GET', '/data_sources/' . rawurlencode($dataSourceId)));
    $options = $source['properties']['Tipe']['select']['options'] ?? [];
    $names = [];
    foreach (is_array($options) ? $options : [] as $option) {
        if (is_array($option) && is_string($option['name'] ?? null) && $option['name'] !== '') $names[] = $option['name'];
    }
    return $names;
}