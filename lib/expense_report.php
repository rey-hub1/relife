<?php

declare(strict_types=1);
require_once __DIR__ . '/moneyline_notion.php';

function expense_report_periods(DateTimeImmutable $date): array
{
    $date = $date->setTimezone(new DateTimeZone('Asia/Jakarta'));
    $periods = [];
    if ($date->format('N') === '7') $periods['Mingguan'] = $date->modify('monday this week')->setTime(0, 0);
    if ($date->format('j') === $date->format('t')) $periods['Bulanan'] = $date->modify('first day of this month')->setTime(0, 0);
    return $periods;
}

/** Scheduled periods since activation, including today after 20:00 WIB. */
function expense_report_due(DateTimeImmutable $now, DateTimeImmutable $since): array
{
    $now = $now->setTimezone(new DateTimeZone('Asia/Jakarta'));
    $due = [];
    $first = $since->setTimezone(new DateTimeZone('Asia/Jakarta'))->setTime(20, 0);
    for ($end = $first; $end <= $now; $end = $end->modify('+1 day')) {
        if ($end < $since) continue;
        foreach (expense_report_periods($end) as $label => $start) $due[] = ['label' => $label, 'start' => $start, 'end' => $end];
    }
    return $due;
}

function expense_report_text(array $rows, string $label, DateTimeImmutable $start, DateTimeImmutable $end, bool $preview = false): string
{
    $categories = []; $items = []; $count = 0;
    foreach ($rows as $row) {
        if (!$row['date'] || $row['date'] < $start->format('Y-m-d') || $row['date'] > $end->format('Y-m-d') || $row['amount'] >= 0 || in_array($row['category'], MONEYLINE_NEUTRAL, true)) continue;
        $amount = -$row['amount']; $category = $row['category'] ?: 'Lainnya';
        $categories[$category] = ($categories[$category] ?? 0) + $amount;
        $items[] = [$row['name'] ?: 'Tanpa nama', $amount]; $count++;
    }
    arsort($categories); usort($items, fn($a, $b) => $b[1] <=> $a[1]);
    $rupiah = fn($n) => 'Rp' . number_format($n, 0, ',', '.');
    $text = "📊 *Laporan Pengeluaran $label*\n" . $start->format('d/m/Y') . '–' . $end->format('d/m/Y') . ($preview ? ' (sementara)' : '') . "\n\n";
    $total = array_sum($categories);
    $text .= 'Total: *' . $rupiah($total) . "* dari $count transaksi\n\n";
    if (!$count) return $text . 'Belum ada pengeluaran tercatat.';
    $text .= "*Berdasarkan kategori*\n";
    foreach ($categories as $name => $amount) $text .= '• ' . $name . ': ' . $rupiah($amount) . ' (' . round($amount / $total * 100) . "%)\n";
    $text .= "\n*Transaksi terbesar*\n";
    foreach (array_slice($items, 0, 3) as [$name, $amount]) $text .= '• ' . $name . ': ' . $rupiah($amount) . "\n";
    return $text . "\nKategori terbesar: " . array_key_first($categories) . ' (' . round(reset($categories) / $total * 100) . '% dari pengeluaran).';
}
