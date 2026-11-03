<?php

declare(strict_types=1);

require_once __DIR__ . '/notion_app.php';
require_once __DIR__ . '/habits.php';

/**
 * Habits as tasks: every day a habit is due, a task for it appears in the user's Notion Task
 * Database, the same one the Task page shows.
 *
 * The job (tools/sync-habits-notion.php) creates today's tasks, one per habit that is due
 * today (every day, on chosen weekdays, or every N days; see habit_is_due). Ticking the habit in
 * LifeOS ticks the task, and ticking the task (in the Task page or in Notion) checks the habit
 * in. Every task it writes is remembered in habit_notion_pages together with the title and Done
 * state Notion was last given, so running the job again never duplicates a task, only what
 * changed is written, and a deleted habit's tasks can all be found.
 *
 * Deleting a habit sends all of its tasks (earlier days included) to the Notion trash and the
 * habit never gets another one. Archiving only removes the tasks from today on. A task deleted
 * by hand is not made again that day. Tasks are made one day at a time on purpose: the Task page
 * lists the newest tasks, so a month of habit tasks created at once would bury the real ones.
 *
 * Only a title property is required. The date, checkbox and "Tipe" select are looked up by type
 * and name (preferring "Due Date", "Done" and "Tipe"), so the database keeps whatever it has.
 */

/** A claimed task that never got its page this long ago is treated as abandoned. */
const HABIT_NOTION_CLAIM_SECONDS = 600;
/** Rows older than this are no longer needed, so they are pruned (and a deleted habit leaves nothing older behind). */
const HABIT_NOTION_KEEP_DAYS = 400;
/** After this many Notion calls in a row fail, a run stops and leaves the rest to the next run. */
const HABIT_NOTION_STOP_AFTER = 3;
/** Pages the delete request itself trashes when it cannot start the background job. */
const HABIT_NOTION_INLINE_TRASH = 5;
/** How many days back a tick or a rename still reaches an existing task. */
const HABIT_NOTION_LOOKBACK_DAYS = 7;
/** The "Tipe" every habit task carries, so the Task page can tell them apart. */
const HABIT_NOTION_TAG = 'Habit';

/** @return array{title:string, date:?string, done:?string, tag:?string} */
function habit_notion_columns(array $dataSource): array
{
    $title = null;
    $dates = [];
    $checks = [];
    $selects = [];
    foreach ((array) ($dataSource['properties'] ?? []) as $name => $property) {
        $type = is_array($property) ? (string) ($property['type'] ?? '') : '';
        $name = (string) $name;
        if ($type === 'title') $title ??= $name;
        elseif ($type === 'date') $dates[] = $name;
        elseif ($type === 'checkbox') $checks[] = $name;
        elseif ($type === 'select') $selects[] = $name;
    }
    if ($title === null) {
        throw new ApiException(422, 'notion_habits_schema', 'The Notion task database needs a title property for the habit name.');
    }
    $pick = static function (array $names, array $preferred, bool $fallback = true): ?string {
        foreach ($preferred as $wanted) {
            foreach ($names as $name) if (strcasecmp($name, $wanted) === 0) return $name;
        }
        return $fallback ? ($names[0] ?? null) : null;
    };
    return [
        'title' => $title,
        'date' => $pick($dates, ['Due Date', 'Date', 'Tanggal']),
        'done' => $pick($checks, ['Done', 'Selesai', 'Completed']),
        'tag' => $pick($selects, ['Tipe', 'Type', 'Tag'], false),
    ];
}

/** @return array<string,mixed> Notion page properties for one habit on one day */
function habit_notion_properties(array $columns, string $name, string $date, bool $done): array
{
    $properties = [$columns['title'] => ['title' => notion_app_rich_text($name)]];
    if ($columns['date'] !== null) $properties[$columns['date']] = ['date' => ['start' => $date]];
    if ($columns['done'] !== null) $properties[$columns['done']] = ['checkbox' => $done];
    if ($columns['tag'] !== null) $properties[$columns['tag']] = ['select' => ['name' => HABIT_NOTION_TAG]];
    return $properties;
}

/** The data source the habit tasks go to: the one pinned with LIFEOS_NOTION_HABITS_DS, else the Task page's own. */
function habit_notion_data_source(NotionClient $client): string
{
    $pinned = trim((string) life_os_setting('notion_habits_data_source', 'LIFEOS_NOTION_HABITS_DS', ''));
    return notion_app_data_source_id($client, $pinned !== '' ? 'habits' : 'tasks');
}

/**
 * What a Notion page says about a habit task.
 *
 * @return array{title:string, done:?bool, date:string, gone:bool, parent:string}
 */
function habit_notion_page_state(array $page, array $columns): array
{
    $title = '';
    foreach ((array) ($page['properties'][$columns['title']]['title'] ?? []) as $span) if (is_array($span)) $title .= (string) ($span['plain_text'] ?? '');
    return [
        'title' => trim($title),
        'done' => $columns['done'] !== null ? ($page['properties'][$columns['done']]['checkbox'] ?? false) === true : null,
        'date' => $columns['date'] !== null ? substr((string) ($page['properties'][$columns['date']]['date']['start'] ?? ''), 0, 10) : '',
        'gone' => !empty($page['in_trash']) || !empty($page['archived']),
        'parent' => strtolower(str_replace('-', '', (string) ($page['parent']['data_source_id'] ?? ''))),
    ];
}

/** True when Notion says the page no longer exists (deleted, or already in the trash). */
function habit_notion_gone(NotionException $error): bool
{
    return $error->status === 404 || ($error->status === 400 && stripos($error->getMessage(), 'archived') !== false);
}

/**
 * Trashes a page; Notion cannot destroy a row, so it can still be restored from the trash.
 *
 * @throws NotionException when Notion is unreachable or refuses for another reason
 */
function habit_notion_trash_page(NotionClient $client, string $pageId): void
{
    try {
        $client->call('PATCH', '/pages/' . rawurlencode($pageId), ['in_trash' => true]);
    } catch (NotionException $error) {
        if (!habit_notion_gone($error)) throw $error;
    }
}

/** Notion allows about three requests a second. */
function habit_notion_default_pause(): void
{
    usleep(340000);
}

/** @return list<string> every day from $from to $to, both included */
function habit_notion_days(string $from, string $to): array
{
    $days = [];
    for ($day = new DateTimeImmutable($from), $end = new DateTimeImmutable($to); $day <= $end; $day = $day->modify('+1 day')) $days[] = $day->format('Y-m-d');
    return $days;
}

/**
 * Every habit task Notion currently holds between two days, by page id; null when the database
 * has no date column to ask with. Trashed pages are not part of an answer.
 *
 * @return ?array<string,array{title:string, done:?bool, date:string, gone:bool, parent:string}>
 * @throws NotionException
 */
function habit_notion_fetch(NotionClient $client, string $dataSourceId, array $columns, string $from, string $to): ?array
{
    if ($columns['date'] === null) return null;
    $and = [
        ['property' => $columns['date'], 'date' => ['on_or_after' => $from]],
        ['property' => $columns['date'], 'date' => ['on_or_before' => $to]],
    ];
    // No filter on the Tipe: Notion refuses one for an option that does not exist yet, which is the case before the first habit task.
    $found = [];
    $cursor = null;
    for ($i = 0; $i < 10; $i++) {
        $payload = ['page_size' => 100, 'filter' => ['and' => $and]];
        if ($cursor !== null) $payload['start_cursor'] = $cursor;
        $response = $client->call('POST', '/data_sources/' . rawurlencode($dataSourceId) . '/query', $payload);
        foreach ((array) ($response['results'] ?? []) as $page) {
            if (is_array($page) && is_string($page['id'] ?? null)) $found[$page['id']] = habit_notion_page_state($page, $columns);
        }
        $cursor = $response['next_cursor'] ?? null;
        if (empty($response['has_more']) || !is_string($cursor)) break;
    }
    return $found;
}

/**
 * The synced and skipped rows between two days, keyed "habitId|date".
 *
 * @return array<string,array{page_id:string, created_at:int, title:string, done:bool, status:string}>
 */
function habit_notion_rows(PDO $db, string $from, string $to): array
{
    $query = $db->prepare("SELECT habit_id, log_date, page_id, created_at, synced_title, synced_done, status FROM habit_notion_pages WHERE user_id = ? AND status IN ('synced', 'skip') AND log_date >= ? AND log_date <= ?");
    $query->execute([life_os_user_id(), $from, $to]);
    $rows = [];
    foreach ($query->fetchAll() as $row) {
        $rows[(int) $row['habit_id'] . '|' . substr((string) $row['log_date'], 0, 10)] = [
            'page_id' => (string) $row['page_id'],
            'created_at' => (int) $row['created_at'],
            'title' => (string) $row['synced_title'],
            'done' => (bool) $row['synced_done'],
            'status' => (string) $row['status'],
        ];
    }
    return $rows;
}

/** @return array<string,true> the "habitId|date" pairs that were checked in between two days */
function habit_notion_done_days(PDO $db, string $from, string $to): array
{
    $query = $db->prepare('SELECT habit_id, log_date FROM habit_logs WHERE user_id = ? AND done = 1 AND log_date >= ? AND log_date <= ?');
    $query->execute([life_os_user_id(), $from, $to]);
    $done = [];
    foreach ($query->fetchAll() as $row) $done[(int) $row['habit_id'] . '|' . substr((string) $row['log_date'], 0, 10)] = true;
    return $done;
}

/** Reserves the habit's task for the day; false when another run already holds or filled it. */
function habit_notion_claim(PDO $db, int $habitId, string $date): bool
{
    $driver = $db->getAttribute(PDO::ATTR_DRIVER_NAME);
    $verb = $driver === 'sqlite' ? 'INSERT OR IGNORE' : ($driver === 'pgsql' ? 'INSERT' : 'INSERT IGNORE');
    $tail = $driver === 'pgsql' ? ' ON CONFLICT DO NOTHING' : '';
    $query = $db->prepare($verb . " INTO habit_notion_pages (user_id, habit_id, log_date, page_id, status, created_at) VALUES (?, ?, ?, '', 'synced', ?)" . $tail);
    $query->execute([life_os_user_id(), $habitId, $date, time()]);
    return $query->rowCount() === 1;
}

function habit_notion_release(PDO $db, int $habitId, string $date): void
{
    $query = $db->prepare('DELETE FROM habit_notion_pages WHERE user_id = ? AND habit_id = ? AND log_date = ?');
    $query->execute([life_os_user_id(), $habitId, $date]);
}

/** Records the page and what it was last told, so an unchanged task is not written again. */
function habit_notion_remember(PDO $db, array $item, string $pageId): void
{
    $save = $db->prepare('UPDATE habit_notion_pages SET page_id = ?, synced_title = ?, synced_done = ? WHERE user_id = ? AND habit_id = ? AND log_date = ?');
    $save->execute([$pageId, $item['name'], $item['done'] ? 1 : 0, life_os_user_id(), $item['habit_id'], $item['date']]);
}

function habit_notion_mark(PDO $db, int $habitId, string $date, string $status): void
{
    $mark = $db->prepare('UPDATE habit_notion_pages SET status = ? WHERE user_id = ? AND habit_id = ? AND log_date = ?');
    $mark->execute([$status, life_os_user_id(), $habitId, $date]);
}

/**
 * What one task needs, given what Notion holds. LifeOS and Notion each change Done on their own,
 * and the state Notion was last given says which side moved: Notion moved, LifeOS had not: the
 * check-in follows Notion (pull); LifeOS moved, or both did: Notion follows LifeOS (push).
 *
 * @param array $item the habit, the day and its row (see habit_notion_work)
 * @return list<array> operations, each with an 'op' of pull, push, settle or drop
 */
function habit_notion_decide(array $item, array $page, string $today): array
{
    $synced = $item['row']['done'];
    $life = $item['done'];
    $notion = $page['done'] ?? $synced;   // a database without a checkbox never disagrees
    // A habit that is not due today any more, and has not been ticked, takes its task back.
    if ($item['date'] === $today && !$item['due'] && !$life && !$notion) return [$item + ['op' => 'drop']];
    $renamed = $page['title'] !== $item['name'];
    if ($notion !== $synced && $life === $synced) {
        $ops = [array_merge($item, ['op' => 'pull', 'done' => $notion])];
        if ($renamed) $ops[] = array_merge($item, ['op' => 'push', 'done' => $notion]);
        return $ops;
    }
    if ($life !== $notion || $renamed) return [array_merge($item, ['op' => 'push', 'done' => $life])];
    return $synced !== $life ? [array_merge($item, ['op' => 'settle', 'done' => $life])] : [];
}

/**
 * What the next sync has to do for today and the days just before it, without touching Notion.
 * $actual is what Notion holds for those days (null: not known, so only LifeOS-side changes show).
 * A task Notion did not return goes to 'check': the sync looks at the page itself, because a
 * task someone deleted is left alone while one that only lags behind in the answer is not.
 *
 * @return array{create:list<array>, check:list<array>, act:list<array>, wait:int}
 */
function habit_notion_work(PDO $db, string $today, ?array $actual = null): array
{
    $from = (new DateTimeImmutable($today))->modify('-' . HABIT_NOTION_LOOKBACK_DAYS . ' days')->format('Y-m-d');
    $rows = habit_notion_rows($db, $from, $today);
    $logged = habit_notion_done_days($db, $from, $today);
    $work = ['create' => [], 'check' => [], 'act' => [], 'wait' => 0];
    foreach (habits_active($db) as $habit) {
        $id = (int) $habit['id'];
        foreach (habit_notion_days($from, $today) as $date) {
            $row = $rows[$id . '|' . $date] ?? null;
            $item = ['habit_id' => $id, 'name' => (string) $habit['name'], 'date' => $date, 'done' => isset($logged[$id . '|' . $date]), 'due' => habit_is_due($habit, $date)];
            if ($row === null) {
                if ($date === $today && $item['due']) $work['create'][] = $item;   // earlier days are history, never added late
                continue;
            }
            if ($row['status'] === 'skip') continue;
            if ($row['page_id'] === '') {
                if (time() - $row['created_at'] < HABIT_NOTION_CLAIM_SECONDS) $work['wait']++;   // another run is creating it
                elseif ($date === $today) $work['create'][] = $item + ['takeover' => true];
                else $work['act'][] = $item + ['op' => 'release'];
                continue;
            }
            $item['page_id'] = $row['page_id'];
            $item['row'] = $row;
            $page = $actual === null ? ['title' => $row['title'], 'done' => null, 'date' => $date, 'gone' => false, 'parent' => ''] : ($actual[$row['page_id']] ?? null);
            if ($page === null) { $work['check'][] = $item; continue; }
            foreach (habit_notion_decide($item, $page, $today) as $op) $work['act'][] = $op;
        }
    }
    usort($work['create'], fn ($a, $b) => [$a['date'], $a['habit_id']] <=> [$b['date'], $b['habit_id']]);
    return $work;
}

/**
 * What the next sync would do, counted per habit name. It reads nothing from Notion, so it
 * shows what LifeOS would send, not what Notion would send back.
 *
 * @return array{create:array<string,int>, update:array<string,int>, trash:int}
 */
function habit_notion_plan(PDO $db, string $today): array
{
    $work = habit_notion_work($db, $today);
    $plan = ['create' => [], 'update' => [], 'trash' => count(habit_notion_trash_queue($db, $today))];
    foreach ($work['create'] as $item) $plan['create'][$item['name']] = ($plan['create'][$item['name']] ?? 0) + 1;
    foreach ($work['act'] as $item) if ($item['op'] === 'push') $plan['update'][$item['name']] = ($plan['update'][$item['name']] ?? 0) + 1;
    return $plan;
}

/**
 * Rows whose page should go to the trash: ones already marked, every row of a habit that no
 * longer exists, and the rows from today on of an archived habit.
 *
 * @return list<array{habit_id:int, log_date:string, page_id:string}>
 */
function habit_notion_trash_queue(PDO $db, string $today): array
{
    $query = $db->prepare(
        "SELECT p.habit_id, p.log_date, p.page_id FROM habit_notion_pages p
         LEFT JOIN habits h ON h.id = p.habit_id AND h.user_id = p.user_id
         WHERE p.user_id = ? AND (p.status = 'trash' OR h.id IS NULL OR (h.archived <> 0 AND p.log_date >= ?))
         ORDER BY p.log_date, p.habit_id"
    );
    $query->execute([life_os_user_id(), $today]);
    return array_map(fn ($row) => ['habit_id' => (int) $row['habit_id'], 'log_date' => substr((string) $row['log_date'], 0, 10), 'page_id' => (string) $row['page_id']], $query->fetchAll());
}

/**
 * Trashes the queued pages, at most $limit of them when given. A failure leaves the row queued
 * so the next run retries it, and a few failures in a row stop the run ($halt).
 */
function habit_notion_drain_trash(PDO $db, NotionClient $client, string $today, callable $pause, array &$report, bool &$halt, ?int $limit = null): void
{
    $streak = 0;
    foreach (habit_notion_trash_queue($db, $today) as $row) {
        if ($halt || ($limit !== null && $limit-- <= 0)) break;
        try {
            if ($row['page_id'] !== '') { habit_notion_trash_page($client, $row['page_id']); $pause(); }
            habit_notion_release($db, $row['habit_id'], $row['log_date']);
            $report['trashed']++;
            $streak = 0;
        } catch (NotionException $error) {
            habit_notion_mark($db, $row['habit_id'], $row['log_date'], 'trash');
            $report['failed'][] = 'trash habit ' . $row['habit_id'] . ' (' . $row['log_date'] . '): ' . $error->getMessage();
            if (++$streak >= HABIT_NOTION_STOP_AFTER) { $halt = true; $report['failed'][] = 'Notion kept failing, so the run stopped early; the next run continues.'; }
        }
    }
}

/** @return array{created:int, updated:int, pulled:int, trashed:int, failed:list<string>} */
function habit_notion_report(): array
{
    return ['created' => 0, 'updated' => 0, 'pulled' => 0, 'trashed' => 0, 'failed' => []];
}

/** Trashes whatever is queued, without creating or updating anything. */
function habit_notion_trash(PDO $db, NotionClient $client, string $today, ?callable $pause = null, ?int $limit = null): array
{
    $report = habit_notion_report();
    $halt = false;
    habit_notion_drain_trash($db, $client, $today, $pause ?? 'habit_notion_default_pause', $report, $halt, $limit);
    return $report;
}

/** Checks a habit in or out because its task changed in Notion; the check-in hook stays quiet meanwhile. */
function habit_notion_apply_done(PDO $db, int $habitId, string $date, bool $done): void
{
    $GLOBALS['habit_notion_applying'] = true;
    try {
        habits_set_completion($db, $habitId, $date, $done);
    } catch (ApiException) {
        // the habit was archived or deleted meanwhile; its tasks are being cleaned up
    } finally {
        unset($GLOBALS['habit_notion_applying']);
    }
}

/**
 * Brings Notion in line with the habits for the current user: today's tasks for the habits that
 * are due, names and Done boxes that follow LifeOS (and ticks made in Notion that follow back),
 * and the trash emptied of deleted habits. Safe to run as often as you like: a task is claimed
 * in the database before Notion is asked to create it, so two overlapping runs cannot both
 * create it.
 *
 * @return array{created:int, updated:int, pulled:int, trashed:int, failed:list<string>}
 */
function habit_notion_sync(PDO $db, NotionClient $client, string $dataSourceId, string $today, ?callable $pause = null): array
{
    $pause ??= 'habit_notion_default_pause';
    $report = habit_notion_report();
    try {
        $columns = habit_notion_columns($client->call('GET', '/data_sources/' . rawurlencode($dataSourceId)));
    } catch (NotionException | ApiException $error) {
        $report['failed'][] = $error->getMessage();
        return $report;
    }

    $halt = false;
    habit_notion_drain_trash($db, $client, $today, $pause, $report, $halt);
    if ($halt) return $report;

    $from = (new DateTimeImmutable($today))->modify('-' . HABIT_NOTION_LOOKBACK_DAYS . ' days')->format('Y-m-d');
    try {
        $actual = habit_notion_fetch($client, $dataSourceId, $columns, $from, $today);
    } catch (NotionException $error) {
        $report['failed'][] = $error->getMessage();
        return $report;
    }

    $streak = 0;
    $fail = function (string $what, NotionException $error) use (&$report, &$streak, &$halt): void {
        $report['failed'][] = $what . ': ' . $error->getMessage();
        if (++$streak >= HABIT_NOTION_STOP_AFTER) { $halt = true; $report['failed'][] = 'Notion kept failing, so the run stopped early; the next run continues.'; }
    };
    $create = function (array $item) use ($db, $client, $dataSourceId, $columns, $pause, &$report, &$streak, $fail): void {
        if (!empty($item['takeover'])) habit_notion_release($db, $item['habit_id'], $item['date']);
        if (!habit_notion_claim($db, $item['habit_id'], $item['date'])) return;
        try {
            $page = $client->createPage($dataSourceId, habit_notion_properties($columns, $item['name'], $item['date'], $item['done']));
            $pause();
            habit_notion_remember($db, $item, (string) ($page['id'] ?? ''));
            $report['created']++;
            $streak = 0;
        } catch (NotionException $error) {
            habit_notion_release($db, $item['habit_id'], $item['date']);
            $fail($item['name'] . ' (' . $item['date'] . ')', $error);
        }
    };

    $work = habit_notion_work($db, $today, $actual);
    $ops = $work['act'];
    $creates = $work['create'];
    $wanted = habit_notion_normalise_id($dataSourceId);
    foreach ($work['check'] as $item) {   // not in Notion's answer: look at the page itself
        if ($halt) break;
        try {
            $state = habit_notion_page_state($client->call('GET', '/pages/' . rawurlencode($item['page_id'])), $columns);
            $pause();
            $streak = 0;
        } catch (NotionException $error) {
            if (!habit_notion_gone($error)) { $fail($item['name'] . ' (' . $item['date'] . ')', $error); continue; }
            $state = ['title' => '', 'done' => null, 'date' => '', 'gone' => true, 'parent' => ''];
        }
        if ($state['gone']) $ops[] = $item + ['op' => 'skip'];                                     // someone deleted it: not made again
        elseif ($state['parent'] !== '' && $state['parent'] !== $wanted) {                          // it lives in another database
            $ops[] = $item + ['op' => 'release'];
            if ($item['date'] === $today && $item['due']) $creates[] = $item;
        } else foreach (habit_notion_decide($item, $state, $today) as $op) $ops[] = $op;
    }

    // Everything that only touches LifeOS comes first, then what needs Notion.
    foreach ($ops as $op) {
        if ($op['op'] === 'pull') {
            habit_notion_apply_done($db, $op['habit_id'], $op['date'], $op['done']);
            $save = $db->prepare('UPDATE habit_notion_pages SET synced_done = ? WHERE user_id = ? AND habit_id = ? AND log_date = ?');
            $save->execute([$op['done'] ? 1 : 0, life_os_user_id(), $op['habit_id'], $op['date']]);
            $report['pulled']++;
        } elseif ($op['op'] === 'settle') {
            $save = $db->prepare('UPDATE habit_notion_pages SET synced_done = ? WHERE user_id = ? AND habit_id = ? AND log_date = ?');
            $save->execute([$op['done'] ? 1 : 0, life_os_user_id(), $op['habit_id'], $op['date']]);
        } elseif ($op['op'] === 'release') habit_notion_release($db, $op['habit_id'], $op['date']);
        elseif ($op['op'] === 'skip') habit_notion_mark($db, $op['habit_id'], $op['date'], 'skip');
        elseif ($op['op'] === 'drop') habit_notion_mark($db, $op['habit_id'], $op['date'], 'trash');
    }
    foreach ($ops as $op) {
        if ($halt) break;
        if ($op['op'] !== 'push') continue;
        $op['done'] = (bool) $op['done'];
        try {
            $client->updatePage($op['page_id'], habit_notion_properties($columns, $op['name'], $op['date'], $op['done']));
            $pause();
            habit_notion_remember($db, $op, $op['page_id']);
            $report['updated']++;
            $streak = 0;
        } catch (NotionException $error) {
            if (habit_notion_gone($error)) { habit_notion_mark($db, $op['habit_id'], $op['date'], 'skip'); continue; }   // deleted since the answer came back
            $fail($op['name'] . ' (' . $op['date'] . ')', $error);
        }
    }
    foreach ($creates as $item) {
        if ($halt) break;
        $create($item);
    }
    if (!$halt) habit_notion_drain_trash($db, $client, $today, $pause, $report, $halt);

    $prune = $db->prepare('DELETE FROM habit_notion_pages WHERE user_id = ? AND status IN (\'synced\', \'skip\') AND log_date < ?');
    $prune->execute([life_os_user_id(), (new DateTimeImmutable($today))->modify('-' . HABIT_NOTION_KEEP_DAYS . ' days')->format('Y-m-d')]);
    return $report;
}

function habit_notion_normalise_id(string $id): string
{
    return strtolower(str_replace('-', '', $id));
}

/**
 * A habit was just deleted: every task it has in Notion, earlier days and later days alike, is
 * queued for the trash and the habit gets no more. Without a client the rows are only queued,
 * and the next sync trashes them.
 *
 * @return int how many pages were trashed now
 */
function habit_notion_forget(PDO $db, int $habitId, ?NotionClient $client, string $today, ?callable $pause = null): int
{
    $mark = $db->prepare("UPDATE habit_notion_pages SET status = 'trash' WHERE user_id = ? AND habit_id = ?");
    $mark->execute([life_os_user_id(), $habitId]);
    return $client === null ? 0 : habit_notion_trash($db, $client, $today, $pause)['trashed'];
}

/** Starts the sync (or, with --trash-only, only the trash job) in the background, so a request does not wait for Notion. */
function habit_notion_spawn(string $argument = ''): bool
{
    $script = dirname(__DIR__) . '/tools/sync-habits-notion.php';
    $disabled = array_map('trim', explode(',', (string) ini_get('disable_functions')));
    if (!is_file($script) || !function_exists('exec') || in_array('exec', $disabled, true)) return false;
    $php = PHP_BINDIR . '/php';
    if (!is_executable($php)) $php = 'php';
    exec(escapeshellarg($php) . ' ' . escapeshellarg($script) . ($argument !== '' ? ' ' . escapeshellarg($argument) : '') . ' > /dev/null 2>&1 &', $output, $code);
    return $code === 0;
}

/**
 * The hook for the habit delete endpoint. The habit is already gone, so nothing here may
 * fail the request: accounts that never synced to Notion cost one cheap query. The rows are
 * queued at once; a background job trashes them, and if it cannot start, the request trashes
 * a few and the hourly job the rest.
 *
 * @param ?callable():bool            $spawn   starts the background job; true when it started
 * @param ?callable():NotionClient    $connect gives the account's Notion client; throws when there is none
 */
function habit_notion_after_delete(PDO $db, int $habitId, ?callable $spawn = null, ?callable $connect = null): void
{
    try {
        $known = $db->prepare('SELECT 1 FROM habit_notion_pages WHERE user_id = ? AND habit_id = ? LIMIT 1');
        $known->execute([life_os_user_id(), $habitId]);
        if ($known->fetchColumn() === false) return;
        $today = api_today();
        habit_notion_forget($db, $habitId, null, $today);
        try { $client = $connect !== null ? $connect() : notion_app_client($db); } catch (Throwable) { return; }   // no Notion connection: the hourly job finishes it once there is one
        if (!($spawn ?? fn (): bool => habit_notion_spawn('--trash-only'))()) habit_notion_trash($db, $client, $today, null, HABIT_NOTION_INLINE_TRASH);
    } catch (Throwable $error) {
        error_log('Habit Notion cleanup failed: ' . $error->getMessage());
    }
}

/**
 * A habit was checked in or out in LifeOS. When its task in Notion does not show that yet, a
 * background sync catches it up at once instead of at the next hourly run. Check-ins that came
 * from Notion itself are ignored here.
 *
 * @param ?callable():bool $spawn starts the sync; true when it started
 */
function habit_notion_checkin_changed(PDO $db, int $habitId, string $date, bool $done, ?callable $spawn = null): void
{
    if (!empty($GLOBALS['habit_notion_applying'])) return;
    $row = $db->prepare("SELECT page_id, synced_done FROM habit_notion_pages WHERE user_id = ? AND habit_id = ? AND log_date = ? AND status = 'synced'");
    $row->execute([life_os_user_id(), $habitId, $date]);
    $task = $row->fetch();
    if (!$task || (string) $task['page_id'] === '' || (bool) $task['synced_done'] === $done) return;
    ($spawn ?? $GLOBALS['habit_notion_spawn'] ?? fn (): bool => habit_notion_spawn())();
}

/**
 * The Task page ticked a task (or unticked it). If it is a habit's task, the habit is checked in
 * or out at once, without waiting for the hourly sync.
 */
function habit_notion_task_changed(PDO $db, string $pageId, bool $done): void
{
    try {
        $row = $db->prepare("SELECT habit_id, log_date, synced_done FROM habit_notion_pages WHERE user_id = ? AND page_id = ? AND status = 'synced'");
        $row->execute([life_os_user_id(), $pageId]);
        $task = $row->fetch();
        if (!$task || (bool) $task['synced_done'] === $done) return;
        $date = substr((string) $task['log_date'], 0, 10);
        habit_notion_apply_done($db, (int) $task['habit_id'], $date, $done);
        $save = $db->prepare('UPDATE habit_notion_pages SET synced_done = ? WHERE user_id = ? AND habit_id = ? AND log_date = ?');
        $save->execute([$done ? 1 : 0, life_os_user_id(), (int) $task['habit_id'], $date]);
    } catch (Throwable $error) {
        error_log('Habit Notion task hook failed: ' . $error->getMessage());
    }
}

/** The Task page deleted a task. If it was a habit's, that day is left alone: no new task is made for it. */
function habit_notion_task_deleted(PDO $db, string $pageId): void
{
    try {
        $mark = $db->prepare("UPDATE habit_notion_pages SET status = 'skip' WHERE user_id = ? AND page_id = ? AND status = 'synced'");
        $mark->execute([life_os_user_id(), $pageId]);
    } catch (Throwable $error) {
        error_log('Habit Notion task hook failed: ' . $error->getMessage());
    }
}
