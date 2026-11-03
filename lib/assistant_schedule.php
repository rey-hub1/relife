<?php

declare(strict_types=1);

require_once __DIR__ . '/notion_app.php';

/**
 * Timed events with a start and an end, the web counterpart of "Tool: Create Schedule".
 *
 * The WhatsApp bot writes a schedule as a row in the Notion "Task Database": Date holds the
 * time range and Due Date the start. The same rows are written here, so both paths share one
 * calendar. A schedule is told apart from a task by its Date having an end.
 *
 * Both times are required. One time alone is ambiguous (is it the start? how long?) and the
 * model is told to ask rather than guess.
 */
const SCHEDULE_ACTIONS = ['create', 'list'];

function assistant_schedule(array $input, array $config): mixed
{
    $action = assistant_pick($input, 'action', SCHEDULE_ACTIONS);
    $client = assistant_notion_client($config);
    $source = notion_app_data_source_id($client, 'tasks');
    return $action === 'create' ? schedule_create($client, $source, $input) : schedule_list($client, $source, $input);
}

function schedule_time(mixed $value, string $field): string
{
    $text = is_string($value) ? trim($value) : '';
    if ($text === '') {
        throw new ApiException(422, 'validation_error', $field . ' is required. A schedule needs both a start and an end time: if the user gave only one, ask when it ends; do not guess.');
    }
    if (preg_match('/^([01]?\d|2[0-3])[:.]([0-5]\d)$/D', $text, $match) !== 1) throw new ApiException(422, 'validation_error', $field . ' must look like 09:30.');
    return sprintf('%02d:%s', (int) $match[1], $match[2]);
}

function schedule_create(NotionClient $client, string $source, array $input): array
{
    $title = assistant_required($input, 'title');
    $date = api_date($input['date'] ?? null, 'date');
    if ($date === null) throw new ApiException(422, 'validation_error', 'date is required (YYYY-MM-DD).');
    $start = schedule_time($input['start_time'] ?? null, 'start_time');
    $end = schedule_time($input['end_time'] ?? null, 'end_time');
    if ($end <= $start) throw new ApiException(422, 'validation_error', 'end_time must be after start_time on the same day. Ask the user when it really ends.');

    $zone = life_os_timezone();
    $properties = [
        'Name' => ['title' => notion_app_rich_text($title)],
        'Date' => ['date' => ['start' => $date . 'T' . $start . ':00', 'end' => $date . 'T' . $end . ':00', 'time_zone' => $zone]],
        'Due Date' => ['date' => ['start' => $date . 'T' . $start . ':00', 'time_zone' => $zone]],
    ];
    try {
        $page = $client->createPage($source, $properties, true);
    } catch (NotionException $error) {
        throw new ApiException(502, 'notion_failed', $error->getMessage());
    }
    return ['saved' => true, 'id' => (string) ($page['id'] ?? ''), 'title' => $title, 'date' => $date, 'start_time' => $start, 'end_time' => $end, 'timezone' => $zone];
}

/** "2026-10-31T09:00:00.000+07:00" -> [date, time] as written, without converting the zone. */
function schedule_parts(mixed $iso): array
{
    if (is_string($iso) && preg_match('/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/', $iso, $match) === 1) return [$match[1], $match[2] ?? ''];
    return ['', ''];
}

/** Schedules (rows whose Date is a range) from a day on, soonest first. Defaults to the next 7 days. */
function schedule_list(NotionClient $client, string $source, array $input): array
{
    $from = isset($input['from']) && is_string($input['from']) && $input['from'] !== '' ? api_date($input['from'], 'from') : (isset($input['date']) && is_string($input['date']) && $input['date'] !== '' ? api_date($input['date'], 'date') : api_today());
    $to = isset($input['to']) && is_string($input['to']) && $input['to'] !== '' ? api_date($input['to'], 'to') : (isset($input['date']) && is_string($input['date']) && $input['date'] !== '' ? $from : (new DateTimeImmutable($from))->modify('+7 days')->format('Y-m-d'));
    try {
        $response = $client->queryDataSource($source, ['and' => [
            ['property' => 'Date', 'date' => ['on_or_after' => $from]],
            ['property' => 'Date', 'date' => ['on_or_before' => $to]],
        ]], [['property' => 'Date', 'direction' => 'ascending']], 100);
    } catch (NotionException $error) {
        throw new ApiException(502, 'notion_failed', $error->getMessage());
    }
    $events = [];
    foreach (($response['results'] ?? []) as $page) {
        if (!is_array($page)) continue;
        $range = $page['properties']['Date']['date'] ?? null;
        if (!is_array($range) || !is_string($range['end'] ?? null) || $range['end'] === '') continue;
        [$day, $start] = schedule_parts($range['start'] ?? null);
        [, $end] = schedule_parts($range['end']);
        $title = '';
        foreach ((array) ($page['properties']['Name']['title'] ?? []) as $span) if (is_array($span)) $title .= (string) ($span['plain_text'] ?? '');
        $events[] = ['id' => (string) ($page['id'] ?? ''), 'title' => trim($title), 'date' => $day, 'start_time' => $start, 'end_time' => $end];
    }
    return ['from' => $from, 'to' => $to, 'events' => $events, 'note' => $events === [] ? 'No schedule in that range.' : null];
}
