<?php

declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once dirname(__DIR__) . '/db.php';
require_once dirname(__DIR__) . '/lib/expense_report.php';
$db = life_os_db();
$users = $db->query('SELECT id FROM app_users WHERE active = 1 ORDER BY id')->fetchAll(PDO::FETCH_COLUMN);
if (count($users) !== 1) { fwrite(STDERR, "Preview membutuhkan tepat satu akun aktif.\n"); exit(1); }
$GLOBALS['life_os_request_user_id'] = (int) $users[0];
$source = moneyline_source($db);
$rows = moneyline_all($source['client'], $source['dataSourceId']);
if (count($rows) >= MONEYLINE_PAGE_SIZE * MONEYLINE_MAX_PAGES) throw new RuntimeException('Data Notion mungkin terpotong; laporan dibatalkan.');
$today = new DateTimeImmutable('today', new DateTimeZone('Asia/Jakarta'));
foreach (['Mingguan' => $today->modify('monday this week'), 'Bulanan' => $today->modify('first day of this month')] as $label => $start) {
    echo expense_report_text($rows, $label, $start, $today, true) . "\n\n";
}
