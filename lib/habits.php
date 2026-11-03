<?php

declare(strict_types=1);

require_once __DIR__ . '/user_context.php';

function habits_active(PDO $db): array
{
    return $db->query("SELECT id, name, category, color, icon, created_at, repeat_kind, repeat_days, repeat_every FROM habits WHERE user_id = " . life_os_user_id() . " AND archived = 0 ORDER BY CASE WHEN category = '' THEN 1 ELSE 0 END, lower(category), id")->fetchAll();
}

/**
 * Checks a habit's repeat settings. Anything left out keeps $current's value (a new habit is daily).
 *
 * @return array{repeat_kind:string, repeat_days:string, repeat_every:int}
 * @throws ApiException when the settings do not make sense
 */
function habit_repeat_input(array $input, ?array $current = null): array
{
    $kind = (string) ($input['repeat_kind'] ?? $current['repeat_kind'] ?? 'daily');
    if (!in_array($kind, ['daily', 'weekly', 'every'], true)) throw new ApiException(422, 'validation_error', 'repeat_kind must be daily, weekly or every.');
    $days = $input['repeat_days'] ?? $current['repeat_days'] ?? '';
    if (is_string($days)) $days = $days === '' ? [] : explode(',', $days);
    if (!is_array($days)) throw new ApiException(422, 'validation_error', 'repeat_days must be a list of weekdays.');
    $days = array_values(array_unique(array_map('intval', $days)));
    sort($days);
    foreach ($days as $day) if ($day < 1 || $day > 7) throw new ApiException(422, 'validation_error', 'Weekdays run from 1 (Monday) to 7 (Sunday).');
    $every = (int) ($input['repeat_every'] ?? $current['repeat_every'] ?? 1);
    if ($kind === 'weekly' && $days === []) throw new ApiException(422, 'validation_error', 'Pick at least one day of the week.');
    if ($kind === 'weekly' && count($days) === 7) $kind = 'daily';   // every weekday is just every day
    if ($kind === 'every' && ($every < 2 || $every > 90)) throw new ApiException(422, 'validation_error', 'Repeat every 2 to 90 days.');
    return [
        'repeat_kind' => $kind,
        'repeat_days' => $kind === 'weekly' ? implode(',', $days) : '',
        'repeat_every' => $kind === 'every' ? $every : 1,
    ];
}

/** True when the habit is due on $date: every day, a chosen weekday, or every N days from the day it was made. */
function habit_is_due(array $habit, string $date): bool
{
    $kind = (string) ($habit['repeat_kind'] ?? 'daily');
    if ($kind === 'weekly') {
        $days = array_filter(explode(',', (string) ($habit['repeat_days'] ?? '')), 'strlen');
        return in_array((new DateTimeImmutable($date))->format('N'), $days, true);
    }
    if ($kind === 'every') {
        $every = max(2, (int) ($habit['repeat_every'] ?? 2));
        $from = new DateTimeImmutable(substr((string) ($habit['created_at'] ?? $date), 0, 10));
        $passed = (int) $from->diff(new DateTimeImmutable($date))->format('%r%a');
        return $passed >= 0 && $passed % $every === 0;
    }
    return true;
}

function habits_today(PDO $db, ?string $date = null): array
{
    $date ??= api_today();
    $query = $db->prepare('SELECT habit_id FROM habit_logs WHERE user_id = ' . life_os_user_id() . ' AND log_date = ? AND done = 1');
    $query->execute([$date]);
    $completed = array_map('strval', $query->fetchAll(PDO::FETCH_COLUMN));
    $habits = array_map(fn ($habit) => ['id' => (int) $habit['id'], 'name' => $habit['name'], 'category' => $habit['category'], 'repeat_kind' => $habit['repeat_kind'], 'repeat_days' => $habit['repeat_days'], 'repeat_every' => (int) $habit['repeat_every'], 'due' => habit_is_due($habit, $date), 'done' => in_array((string) $habit['id'], $completed, true)], habits_active($db));
    return ['date' => $date, 'habits' => $habits];
}

/** Tells the Notion task about a check-in; never fails it. The Notion code is only loaded when there is something to tell. */
function habit_notion_after_checkin(PDO $db, int $habitId, string $date, bool $done): void
{
    try {
        require_once __DIR__ . '/habit_notion.php';
        habit_notion_checkin_changed($db, $habitId, $date, $done);
    } catch (Throwable $error) {
        error_log('Habit Notion check-in hook failed: ' . $error->getMessage());
    }
}

function habits_set_completion(PDO $db, int $id, string $date, bool $done): array
{
    $db->beginTransaction();
    try {
        $driver = $db->getAttribute(PDO::ATTR_DRIVER_NAME);
        $lock = ($driver === 'sqlite') ? '' : ' FOR UPDATE';
        $query = $db->prepare('SELECT id FROM habits WHERE user_id = ' . life_os_user_id() . ' AND id = ? AND archived = 0' . $lock);
        $query->execute([$id]);
        if ($query->fetchColumn() === false) throw new ApiException(404, 'not_found', 'Active habit not found.');
        if ($done) {
            $query = $db->prepare($driver === 'mysql'
                ? 'INSERT INTO habit_logs (user_id, habit_id, log_date, done, created_at) VALUES (' . life_os_user_id() . ', ?, ?, 1, ?) ON DUPLICATE KEY UPDATE done = 1'
                : 'INSERT INTO habit_logs (user_id, habit_id, log_date, done, created_at) VALUES (' . life_os_user_id() . ', ?, ?, 1, ?) ON CONFLICT(habit_id, log_date) DO UPDATE SET done = 1');
            $query->execute([$id, $date, gmdate('Y-m-d\TH:i:s\Z')]);
        } else {
            $query = $db->prepare('DELETE FROM habit_logs WHERE user_id = ' . life_os_user_id() . ' AND habit_id = ? AND log_date = ?');
            $query->execute([$id, $date]);
        }
        $db->commit();
        habit_notion_after_checkin($db, $id, $date, $done);
        return ['habit_id' => $id, 'date' => $date, 'done' => $done];
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
}

function habits_api(PDO $db, string $method, ?string $id, string $action, array $body): array
{
    if ($id === null) { api_method(['GET'], $method); return $action === 'today' ? habits_today($db) : habits_active($db); }
    api_method(['POST', 'DELETE'], $method);
    if (!ctype_digit($id) || (int) $id < 1) throw new ApiException(422, 'validation_error', 'Habit id must be a positive integer.');
    api_fields($body, ['date']);
    $date = api_date($body['date'] ?? api_today(), 'date');
    if ($date === null) throw new ApiException(422, 'validation_error', 'date must be a real ISO date.');
    return habits_set_completion($db, (int) $id, $date, $method === 'POST');
}
