<?php

declare(strict_types=1);

// Puts the habits into the Notion Task Database as tasks: every day a habit is due (every day, on
// chosen weekdays, or every N days), a task with the habit's name and that day as its due date
// appears, tagged "Habit" so the Task page can tell it apart. The Done box follows the habit's
// check-in, and ticking the task in Notion or in the Task page checks the habit in.
// Idempotent: every task is claimed in the database before Notion is asked to create it, and the
// title and Done state Notion was last given are remembered, so running this every hour, or from
// two overlapping cron jobs, still leaves one task per habit per day and only writes what changed.
// Tasks are made one day at a time: the Task page lists the newest tasks, so making a month at
// once would bury the real ones. A task you delete is not made again that day.
//
// A habit you delete in LifeOS loses every task it has (earlier days included) and never gets
// another: the delete starts `--trash-only` in the background, and this job retries whatever
// Notion refused. A habit you archive only loses its tasks from today on.
//
// The target is the Task page's database ("Task Database"); pin another with
// LIFEOS_NOTION_HABITS_DS. It needs a title property; a date, a checkbox and a "Tipe" select are used
// when present (preferring "Due Date", "Done" and "Tipe"). Share it with your Notion integration.
//
// Example cron entry (every hour; the day is judged in the LifeOS timezone):
//   0 * * * * php /path/to/lifeos/tools/sync-habits-notion.php
//
// Preview what LifeOS would send, without touching Notion or the database:  php tools/sync-habits-notion.php --dry-run
// Only empty the trash queue (what a habit delete starts):  php tools/sync-habits-notion.php --trash-only
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once dirname(__DIR__) . '/db.php';
require_once dirname(__DIR__) . '/lib/habit_notion.php';

$dryRun = in_array('--dry-run', $argv, true);
$trashOnly = in_array('--trash-only', $argv, true);
$db = life_os_db();
$today = api_today();
$users = $db->query(
    "SELECT u.id FROM app_users u WHERE u.active = 1 AND (
        EXISTS (SELECT 1 FROM habits h WHERE h.user_id = u.id AND h.archived = 0)
        OR EXISTS (SELECT 1 FROM habit_notion_pages p WHERE p.user_id = u.id)
    ) ORDER BY u.id"
)->fetchAll(PDO::FETCH_COLUMN);
$failed = 0;
foreach ($users as $userId) {
    $GLOBALS['life_os_request_user_id'] = (int) $userId;
    if ($dryRun) {
        $plan = habit_notion_plan($db, $today);
        foreach ($plan['create'] as $name => $count) echo "account $userId: would create $count task(s) for $name\n";
        foreach ($plan['update'] as $name => $count) echo "account $userId: would update $count task(s) for $name\n";
        if ($plan['trash'] > 0) echo "account $userId: would trash {$plan['trash']} page(s)\n";
        continue;
    }
    try {
        $client = notion_app_client($db);
    } catch (ApiException $error) {
        echo "account $userId: skipped, " . $error->getMessage() . "\n";
        continue;
    }
    try {
        $report = $trashOnly
            ? habit_notion_trash($db, $client, $today)
            : habit_notion_sync($db, $client, habit_notion_data_source($client), $today);
    } catch (Throwable $error) {
        $failed++;
        echo "account $userId: FAILED " . $error->getMessage() . "\n";
        continue;
    }
    echo $trashOnly
        ? "account $userId: trashed {$report['trashed']}\n"
        : "account $userId: created {$report['created']}, updated {$report['updated']}, checked in from Notion {$report['pulled']}, trashed {$report['trashed']}\n";
    foreach ($report['failed'] as $line) { $failed++; echo "account $userId: FAILED $line\n"; }
}
exit($failed ? 1 : 0);
