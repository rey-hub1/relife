<?php
declare(strict_types=1);
require_once __DIR__ . '/../lib/expense_report.php';
function check_report(bool $ok, string $message): void { if (!$ok) throw new RuntimeException($message); }
$tz = new DateTimeZone('Asia/Jakarta');
$both = expense_report_periods(new DateTimeImmutable('2027-01-31 20:00', $tz));
check_report(array_keys($both) === ['Mingguan', 'Bulanan'], 'Sunday at month end must produce both');
check_report($both['Mingguan']->format('Y-m-d') === '2027-01-25', 'weekly start');
check_report(expense_report_periods(new DateTimeImmutable('2027-02-01 20:00', $tz)) === [], 'ordinary day');
$late = expense_report_due(new DateTimeImmutable('2027-02-01 09:00', $tz), new DateTimeImmutable('2027-01-25 00:00', $tz));
check_report(count($late) === 2 && $late[0]['end']->format('Y-m-d') === '2027-01-31', 'catch up both reports after offline');
check_report(expense_report_due(new DateTimeImmutable('2027-01-31 19:59', $tz), new DateTimeImmutable('2027-01-24 00:00', $tz))[0]['end']->format('Y-m-d') === '2027-01-24', 'do not send today before 20:00');
$rows = [
 ['date'=>'2027-01-31','amount'=>-100,'category'=>'Makan','name'=>'Nasi'],
 ['date'=>'2027-01-31','amount'=>-900,'category'=>'Penyesuaian','name'=>'Koreksi'],
 ['date'=>'2027-01-31','amount'=>-500,'category'=>'Transfer','name'=>'Transfer'],
 ['date'=>'2027-01-24','amount'=>-400,'category'=>'Makan','name'=>'Lama'],
 ['date'=>'2027-01-31','amount'=>300,'category'=>'Gaji','name'=>'Gaji'],
];
$text = expense_report_text($rows, 'Mingguan', $both['Mingguan'], new DateTimeImmutable('2027-01-31', $tz));
check_report(str_contains($text, 'Rp100* dari 1 transaksi'), 'expense total');
check_report(!str_contains($text, 'Koreksi') && !str_contains($text, 'Transfer') && !str_contains($text, 'Lama'), 'excluded entries');
echo "expense_report_test: passed\n";
