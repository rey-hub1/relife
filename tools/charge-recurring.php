<?php

declare(strict_types=1);

// Writes this month's ledger row for every active recurring bill whose day has come
// (Assistant → recurring). Idempotent: each bill is claimed in the database before anything
// is written, so running it every day, twice a day, or by two overlapping cron jobs still
// records each bill once per month. A bill that fails to write releases its claim and is
// retried on the next run. Bills with amount 0 (the amount changes) are never written; they
// are only named in the output on their due day.
//
// A month the job never ran is not back-filled; a day or two late is still charged.
//
// Example cron entry (every day at 07:30, server time; the bill's day is judged in the
// LifeOS timezone):
//   30 7 * * * php /path/to/lifeos/tools/charge-recurring.php
//
// Preview without writing anything:  php tools/charge-recurring.php --dry-run
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once dirname(__DIR__) . '/db.php';
require_once dirname(__DIR__) . '/lib/assistant.php';

$dryRun = in_array('--dry-run', $argv, true);
$db = life_os_db();
$today = new DateTimeImmutable('today', new DateTimeZone(life_os_timezone()));
$users = $db->query("SELECT DISTINCT r.user_id FROM assistant_recurring r JOIN app_users u ON u.id = r.user_id WHERE r.active = 1 AND u.active = 1 ORDER BY r.user_id")->fetchAll(PDO::FETCH_COLUMN);
$failed = 0;
foreach ($users as $userId) {
    $GLOBALS['life_os_request_user_id'] = (int) $userId;
    if ($dryRun) {
        $query = $db->prepare('SELECT * FROM assistant_recurring WHERE user_id = ? AND active = 1 ORDER BY day_of_month, id');
        $query->execute([(int) $userId]);
        foreach ($query->fetchAll() as $row) {
            $due = recurring_due_date($row, $today);
            if ($due !== null) echo "account $userId: would charge {$row['name']} Rp" . number_format((int) $row['amount'], 0, ',', '.') . " ({$row['wallet']}, $due)\n";
        }
        continue;
    }
    $report = recurring_charge_due($db, assistant_config($db), $today);
    foreach ($report['charged'] as $line) echo "account $userId: charged $line\n";
    foreach ($report['reminders'] as $name) echo "account $userId: due today, amount changes, log it yourself: $name\n";
    foreach ($report['failed'] as $line) { $failed++; echo "account $userId: FAILED $line\n"; }
    if ($report['charged'] === [] && $report['failed'] === []) echo "account $userId: nothing to charge\n";
}
exit($failed ? 1 : 0);
