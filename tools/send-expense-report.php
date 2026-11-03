<?php

declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once dirname(__DIR__) . '/db.php';
require_once dirname(__DIR__) . '/lib/expense_report.php';
require_once dirname(__DIR__) . '/lib/waha_client.php';

// Invoke frequently to catch up after downtime. Marker is written before sending: ambiguous network
// failures require manual investigation and are not retried automatically.
$now = new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta'));
$db = life_os_db();
$users = $db->query('SELECT id FROM app_users WHERE active = 1 ORDER BY id')->fetchAll(PDO::FETCH_COLUMN);
if (count($users) !== 1) throw new RuntimeException('Laporan membutuhkan tepat satu akun aktif.');
$GLOBALS['life_os_request_user_id'] = (int) $users[0];
$dir = getenv('HOME') . '/.local/share/relife-expense-reports';
if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException('Direktori status laporan gagal dibuat.');
$baselineFile = $dir . '/enabled-at';
if (!is_file($baselineFile)) throw new RuntimeException('Waktu aktivasi laporan belum tersedia.');
$baseline = new DateTimeImmutable(trim((string) file_get_contents($baselineFile)));
$periods = array_values(array_filter(expense_report_due($now, $baseline), function ($period) use ($dir, $users, $baseline) {
    $marker = $dir . '/' . (int) $users[0] . '-' . strtolower($period['label']) . '-' . $period['end']->format('Y-m-d');
    return $period['end'] >= $baseline && !file_exists($marker);
}));
if (!$periods) exit(0);
$config = assistant_config($db);
if (empty($config['waha_url'])) throw new RuntimeException('WAHA belum dikonfigurasi.');
$source = moneyline_source($db);
$rows = moneyline_all($source['client'], $source['dataSourceId']);
if (count($rows) >= MONEYLINE_PAGE_SIZE * MONEYLINE_MAX_PAGES) throw new RuntimeException('Data Notion mungkin terpotong; laporan dibatalkan.');
foreach ($periods as $period) {
    $label = $period['label'];
    $end = $period['end'];
    $text = expense_report_text($rows, $label, $period['start'], $end);
    if (mb_strlen($text) > WAHA_MESSAGE_LIMIT) throw new RuntimeException('Laporan melebihi batas pesan WAHA.');
    $marker = $dir . '/' . (int) $users[0] . '-' . strtolower($label) . '-' . $end->format('Y-m-d');
    $file = @fopen($marker, 'x');
    if ($file === false) { if (file_exists($marker)) continue; throw new RuntimeException('Tidak dapat membuat penanda laporan.'); }
    fwrite($file, "attempted\n"); fclose($file);
    waha_send_text($config, waha_phone('087898048001') . '@c.us', $text);
    file_put_contents($marker, "sent\n", LOCK_EX);
    echo "$label: terkirim\n";
}
