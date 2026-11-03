<?php

declare(strict_types=1);

require_once __DIR__ . '/typesafe_client.php';
require_once __DIR__ . '/assistant_jev.php';

/**
 * Preflight: decide with Typesafe AI (Jev) whether a message needs a language model.
 *
 * A one-line expense such as "20 beli kopken jago" is not a conversation. Jev answers in
 * about a second with calibrated odds, and when it is confident the entry is written
 * straight to the ledger: no model call, no wait, no token cost. Anything it is unsure
 * about, or any other kind of request, goes to the normal assistant with Jev's reading
 * attached as an advisory hint. The thresholds are the ones the WhatsApp n8n flow uses.
 */
const PREFLIGHT_MIN_INTENT_CONFIDENCE = 0.80;
const PREFLIGHT_MIN_TRANSACTION = 0.75;
const PREFLIGHT_MAX_RISK = 1.75;
const PREFLIGHT_WALLETS = [['seabank', 'SeaBank'], ['sea bank', 'SeaBank'], ['jago', 'Jago'], ['bca', 'BCA'], ['ovo', 'OVO'], ['dana', 'Dana'], ['cash', 'Cash'], ['tunai', 'Cash']];
const PREFLIGHT_CATEGORIES = ['Makan', 'Transport', 'Belanja', 'Tagihan', 'Transfer', 'Lainnya'];

function preflight_questions(): array
{
    return [
        'intent' => ['type' => 'choice', 'instructions' => 'Apa maksud utama pesan user ini? Pilih makna permintaan, bukan sekadar kata yang muncul.', 'criteria' => [
            'record_expense' => 'Mencatat pengeluaran yang sudah terjadi. Singkatan "<jumlah> <barang> <wallet>" seperti "20 beli kopken jago" atau "beli bensin 25rb cash" adalah pengeluaran (angka kecil berarti ribuan rupiah). Menyebut wallet sebagai tempat membayar BUKAN transfer. Menalangi orang lain atau orang lain yang membayar utangnya bukan pengeluaran.',
            'record_income' => 'Mencatat uang masuk atau pemasukan yang sudah terjadi, misalnya "gaji 1,5jt bca" atau "dikasih 50rb dana".',
            'check_balance' => 'Menanyakan saldo atau jumlah uang yang tercatat di wallet, misalnya "saldo jago berapa" atau "duit gue sisa berapa". Bukan pertanyaan tentang uang yang keluar pada suatu periode.',
            'query_expense' => 'Menanyakan berapa uang yang sudah KELUAR atau dibelanjakan pada suatu periode, atau meminta ringkasan, rincian, atau analisis pengeluaran. Contoh: "hari ini keluar berapa", "hari ini ke luar berapa", "bulan ini abis berapa", "pengeluaran minggu ini". Hanya pertanyaan, tidak mencatat apa pun.',
            'create_task' => 'Membuat pengingat, to-do atau tugas yang belum dikerjakan.',
            'create_goal' => 'Membuat target atau goal jangka panjang.',
            'create_note' => 'Menyimpan catatan atau ide tanpa aksi finansial.',
            'mark_habit' => 'Menyatakan sebuah habit sudah dilakukan hari ini, misalnya "udah reading hari ini" atau "olahraga done"; sebuah pernyataan, bukan pertanyaan.',
            'undo_habit' => 'Secara eksplisit membatalkan centang habit yang sudah ditandai selesai, misalnya "batalin centang habit reading hari ini"; bukan sekadar menyatakan belum melakukan.',
            'create_schedule' => 'Membuat jadwal dengan waktu mulai dan selesai.',
            'manage_debt' => 'Mencatat, membayar, atau menagih utang-piutang dengan orang lain. Contoh: "andi utang gw 50rb jago", "gw talangin budi 30rb cash" (menalangi orang lain adalah utang-piutang, BUKAN pengeluaran biasa), "najwa bayar 50rb jago" (orang itu membayar utangnya ke user), "gw minjem ke dian 200rb bca", "utang gw ke budi lunas".',
            'manage_recurring' => 'Mencatat, melihat, menghentikan, atau mengaktifkan lagi langganan atau tagihan rutin bulanan.',
            'track_package' => 'Menambah, mengecek, atau menghapus pelacakan paket. Contoh: "track paket JX1234567890 jnt sepatu" (ada nomor resi dan nama kurir), "hapus resi JX1234567890".',
            'list_debts' => 'Meminta daftar atau total utang-piutang yang masih terbuka, tanpa mencatat apa pun.',
            'list_recurring' => 'Meminta daftar langganan atau tagihan rutin bulanan yang tercatat.',
            'search_notes' => 'Mencari catatan (note) yang sudah ada berdasarkan kata kunci.',
            'open_page' => 'Meminta membuka atau pindah ke halaman aplikasi, misalnya task, notes, goals atau kalender.',
            'start_focus' => 'Meminta memulai pomodoro, sesi fokus, atau istirahat, misalnya "mulai pomodoro", "gas fokus dulu" atau "mau rehat bentar".',
            'list_tasks' => 'Meminta daftar task atau to-do yang masih terbuka, telat, atau jatuh tempo pada tanggal tertentu, misalnya "task besok" atau "ada yang telat ga"; hanya task, tanpa membuat yang baru.',
            'daily_summary' => 'Meminta gambaran hari ini dalam satu ringkasan yang mencakup task dan habit, misalnya "ada apa aja hari ini", "hari ini ada apa" atau "apa yang perlu gue kerjain hari ini".',
            'list_habits' => 'Bertanya habit mana yang sudah atau belum dilakukan hari ini; sebuah pertanyaan, bukan pernyataan sudah melakukan.',
            'list_goals' => 'Meminta daftar semua goal atau progres goal yang tercatat, termasuk goal yang diarsipkan. Bukan membuat goal atau meminta analisis goal tertentu.',
            'list_notes' => 'Meminta daftar semua sticky notes atau catatan yang ada tanpa kata kunci pencarian. Bukan mencari atau membuat catatan.',
            'list_schedule' => 'Menanyakan jadwal atau agenda yang sudah ada pada hari atau rentang tertentu.',
            'check_package' => 'Menanyakan status atau daftar paket dan resi yang sedang dilacak, misalnya "cek paket gue" atau "paket gue udah sampe mana".',
            'recent_transactions' => 'Meminta melihat transaksi uang terakhir yang tercatat.',
            'complete_task' => 'Menandai sebuah task yang sudah ada sebagai selesai.',
            'reconcile_balance' => 'Mengoreksi atau membenerin saldo sebuah wallet agar sama dengan saldo sebenarnya; pesan menyebut kata seperti benerin, koreksi, atau aslinya, misalnya "benerin saldo cash 275". Pembelian biasa bukan koreksi saldo.',
            'transfer_money' => 'Memindahkan uang antara DUA wallet miliknya sendiri: ada wallet asal dan wallet tujuan (kata "transfer", "tf", "pindahin", "ke"), bisa dengan biaya admin. Satu wallet saja, atau sebuah pembelian, bukan transfer.',
            'chat_or_clarify' => 'Obrolan biasa, pertanyaan, rencana yang belum jelas, atau pesan yang perlu diklarifikasi.',
        ]],
        'transaction_happened' => ['type' => 'noul', 'instructions' => 'Apakah user menyatakan transaksi uang sudah terjadi atau ingin langsung dicatat sekarang?', 'criteria' => [
            'true' => 'Ada transaksi yang sudah terjadi atau instruksi jelas untuk mencatatnya sekarang, termasuk singkatan "<jumlah> <barang> <wallet>" seperti "20 beli kopken jago", "beli bensin 25rb cash" atau "gaji 1,5jt bca".',
            'false' => 'Hanya rencana, pertanyaan, perkiraan, atau tidak ada transaksi yang jelas.',
        ]],
        'category' => ['type' => 'choice', 'instructions' => 'Kalau ini pencatatan uang, kategori apa yang paling cocok untuk barang atau layanannya?', 'criteria' => [
            'Makan' => 'Makanan, minuman, kopi, jajan.',
            'Transport' => 'Ojek, bensin, parkir, tol, tiket perjalanan.',
            'Belanja' => 'Membeli barang atau kebutuhan.',
            'Tagihan' => 'Tagihan, langganan, listrik, internet, pulsa, layanan AI.',
            'Transfer' => 'Mengirim uang ke orang lain.',
            'Lainnya' => 'Tidak cocok dengan kategori lain.',
        ]],
        'risk' => ['type' => 'score', 'instructions' => 'Seberapa berisiko jika workflow salah menafsirkan pesan ini?', 'criteria' => [
            '0 = read-only atau obrolan tanpa perubahan data',
            '1 = pencatatan atau perubahan yang dapat dikoreksi, termasuk mencatat satu pengeluaran atau pemasukan dengan jumlah, barang dan wallet yang jelas',
            '2 = transfer, utang, koreksi saldo, atau tindakan yang berdampak langsung pada uang',
        ]],
    ];
}

/** "1.500.000", "1,2jt", "250rb", "20" (under 1000 means thousands) -> rupiah. */
function preflight_parse_rupiah(string $raw, string $unitHint = ''): int
{
    $s = strtolower(trim($raw));
    $s = preg_replace('/^rp\.?\s*/', '', $s) ?? $s;
    $unit = strtolower(trim($unitHint));
    if (preg_match('/^(.*?)\s*(jt|juta|rb|ribu|k|rupiah)$/', $s, $match)) {
        $s = $match[1];
        if ($unit === '') $unit = $match[2];
    }
    $s = preg_replace('/\s/', '', $s) ?? $s;
    $hasDot = str_contains($s, '.');
    $hasComma = str_contains($s, ',');
    if ($hasDot && $hasComma) {
        $s = str_replace(',', '.', str_replace('.', '', $s));
    } elseif ($hasDot) {
        $parts = explode('.', $s);
        // "1.500.000" and "1.500" are thousands separators; "1.5" is a decimal.
        if (count($parts) > 2 || (isset($parts[1]) && strlen($parts[1]) === 3)) $s = implode('', $parts);
    } elseif ($hasComma) {
        $s = str_replace(',', '.', $s);
    }
    if (!is_numeric($s)) return 0;
    $n = (float) $s;
    if ($unit === 'jt' || $unit === 'juta') return (int) round($n * 1000000);
    if (in_array($unit, ['rb', 'ribu', 'k'], true)) return (int) round($n * 1000);
    if ($n > 0 && $n < 1000) return (int) round($n * 1000);
    return (int) round($n);
}

/**
 * Pulls amount, wallet, direction and description out of a one-line message. Returns
 * null when there is no amount, so the caller falls back to the assistant.
 *
 * @return array{amount:int, wallet:string, income:bool, name:string}|null
 */
function preflight_parse_entry(string $message): ?array
{
    $text = mb_strtolower(trim($message));
    $amountPattern = '/(?:rp\.?\s*)?(\d[\d.,]*)\s*(jt|juta|rb|ribu|k|rupiah)?/iu';
    if (!preg_match($amountPattern, $text, $match)) return null;
    $amount = preflight_parse_rupiah($match[1], $match[2] ?? '');
    if ($amount <= 0) return null;
    $wallet = '';
    foreach (PREFLIGHT_WALLETS as [$alias, $label]) {
        if (str_contains($text, $alias)) { $wallet = $label; break; }
    }
    $income = (bool) preg_match('/\b(?:dikasih|di\s+kasih|diberi|terima|menerima|gaji|top\s*up|topup|refund|uang\s+masuk)\b/u', $text);
    $name = preg_replace($amountPattern, '', $text) ?? $text;
    $name = preg_replace('/\b(?:cash|tunai|bca|ovo|dana|seabank|sea bank|jago)\b/u', '', $name) ?? $name;
    $name = preg_replace($income ? '/\b(?:dikasih|di\s+kasih|diberi|terima|menerima|dapat|gaji|top\s*up|topup|refund|uang|masuk|dari)\b/u' : '/\b(?:beli|bayar|pengeluaran|keluar|pake|pakai|buat)\b/u', '', $name) ?? $name;
    $name = trim(preg_replace('/\s+/u', ' ', $name) ?? $name);
    if ($name === '') $name = $income ? 'Pemasukan' : 'Pengeluaran';
    elseif ($income) $name = 'Dari ' . $name;
    return ['amount' => $amount, 'wallet' => $wallet, 'income' => $income, 'name' => $name];
}

function preflight_rupiah(int|float $amount): string
{
    return ($amount < 0 ? '-' : '') . 'Rp' . number_format(abs($amount), 0, ',', '.');
}

/** "Saldo Jago: Rp1.000" for one wallet in the message, or every wallet with a total. Null when the ledger cannot be read. */
function preflight_balance_reply(PDO $db, array $config, string $message): ?string
{
    $result = assistant_run_tool('moneyline', ['action' => 'balances'], $db, $config);
    $data = $result['ok'] ? json_decode($result['result'], true) : null;
    if (!is_array($data) || !isset($data['wallets'])) return null;
    $wanted = '';
    foreach (PREFLIGHT_WALLETS as [$alias, $label]) if (str_contains(mb_strtolower($message), $alias)) { $wanted = $label; break; }
    if ($wanted !== '') return 'Saldo ' . $wanted . ': ' . preflight_rupiah((float) ($data['wallets'][$wanted] ?? 0));
    $lines = [];
    foreach ($data['wallets'] as $wallet => $balance) {
        // Rows with no wallet only matter when they hold money.
        if ($wallet === '(no wallet)' && abs((float) $balance) < 1) continue;
        $lines[] = '- ' . $wallet . ': ' . preflight_rupiah((float) $balance);
    }
    return "Saldo tercatat:\n" . implode("\n", $lines) . "\n\nTotal: " . preflight_rupiah((float) $data['total']);
}

/** The period a spending question names, or null when it names none or one the rules do not know. */
function preflight_spending_period(string $message): ?array
{
    $text = mb_strtolower($message);
    return match (true) {
        (bool) preg_match('/\b(?:minggu|pekan)\s+(?:lalu|kemarin)\b/u', $text) => ['last_week', 'minggu lalu'],
        (bool) preg_match('/\b(?:bulan)\s+(?:lalu|kemarin)\b/u', $text) => ['last_month', 'bulan lalu'],
        (bool) preg_match('/\bkemarin\b/u', $text) => ['yesterday', 'kemarin'],
        (bool) preg_match('/\b(?:hari ini|hr ini|today)\b/u', $text) => ['today', 'hari ini'],
        (bool) preg_match('/\b(?:minggu|pekan)\s+ini\b/u', $text) => ['week', 'minggu ini'],
        (bool) preg_match('/\bbulan\s+ini\b/u', $text) => ['month', 'bulan ini'],
        (bool) preg_match('/\btahun\s+ini\b/u', $text) => ['year', 'tahun ini'],
        default => null,
    };
}

/** "Pengeluaran hari ini: Rp45.000 (3 transaksi)" with the top categories and the biggest item; null when nothing readable came back. */
function preflight_spending_reply(PDO $db, array $config, string $message): ?string
{
    $period = preflight_spending_period($message);
    if ($period === null) return null;
    $text = mb_strtolower($message);
    // Judgement calls (the biggest, comparisons, averages) belong to the model.
    if (preg_match('/\b(?:paling|terbesar|terkecil|bandingin|banding|dibanding|rata|boros|hemat)\b/u', $text) === 1) return null;
    $input = ['action' => 'query', 'period' => $period[0]];
    $scope = '';
    foreach (PREFLIGHT_WALLETS as [$alias, $label]) if (str_contains($text, $alias)) { $input['wallet'] = $label; $scope .= ' di ' . $label; break; }
    foreach (['Makan' => 'makan|jajan|kopi|minum', 'Transport' => 'transport|bensin|ojek|gojek|grab|parkir|tol', 'Belanja' => 'belanja', 'Tagihan' => 'tagihan|listrik|internet|pulsa|langganan'] as $category => $words) {
        if (preg_match('/\b(?:' . $words . ')\b/u', $text) === 1) { $input['category'] = $category; $scope = ' ' . mb_strtolower($category) . $scope; break; }
    }
    $itemised = preg_match('/\b(?:rincian|detail|detailnya|apa aja|apa saja)\b/u', $text) === 1;
    $result = assistant_run_tool('moneyline', $input, $db, $config);
    $data = $result['ok'] ? json_decode($result['result'], true) : null;
    if (!is_array($data) || !isset($data['expense_total'])) return null;
    $lines = ['Pengeluaran' . $scope . ' ' . $period[1] . ': ' . preflight_rupiah((float) $data['expense_total']) . ' (' . (int) $data['expense_count'] . ' transaksi)'];
    if ($itemised) {
        foreach ((array) ($data['largest_expenses'] ?? []) as $item) $lines[] = '- ' . $item['name'] . ': ' . preflight_rupiah((float) $item['amount']) . ' (' . ($item['date'] ?? '') . ')';
        if ((int) $data['expense_count'] > count((array) ($data['largest_expenses'] ?? []))) $lines[] = 'Menampilkan 5 terbesar dari ' . (int) $data['expense_count'] . ' transaksi.';
    } else {
        if (!isset($input['category'])) foreach (array_slice((array) ($data['expense_by_category'] ?? []), 0, 3, true) as $category => $total) $lines[] = '- ' . $category . ': ' . preflight_rupiah((float) $total);
        $largest = $data['largest_expenses'][0] ?? null;
        if (is_array($largest) && (int) $data['expense_count'] > 1) $lines[] = 'Terbesar: ' . $largest['name'] . ' ' . preflight_rupiah((float) $largest['amount']);
    }
    if ((float) ($data['income_total'] ?? 0) > 0) $lines[] = 'Pemasukan: ' . preflight_rupiah((float) $data['income_total']);
    return implode("\n", $lines);
}

/** Whole-message shortcuts that skip even the preflight call, as in the WhatsApp flow. */
const PREFLIGHT_ALIASES = [
    'parkir' => ['name' => 'Parkir', 'amount' => 2000, 'wallet' => 'Cash', 'category' => 'Transport'],
    'parkir motor' => ['name' => 'Parkir', 'amount' => 2000, 'wallet' => 'Cash', 'category' => 'Transport'],
    'parkir mobil' => ['name' => 'Parkir', 'amount' => 2000, 'wallet' => 'Cash', 'category' => 'Transport'],
];

/** "saldo", "saldo jago": a balance question, not a correction ("benerin saldo jago 980"). */
function preflight_is_balance_query(string $message): bool
{
    $text = mb_strtolower(trim($message));
    if (!str_contains($text, 'saldo')) return false;
    return preg_match('/asli|sebenar|sebener|benerin|benarkan|betulin|cocok|koreksi|perbaik|selisih|beda|fix|harusnya|seharusnya|salah|keliru|sesuai/u', $text) !== 1;
}

/**
 * The shortcuts that need no model and no Typesafe call: fixed aliases and balance
 * questions. Returns the finished turn, or null to continue with the preflight.
 */
/** Pomodoro commands: answered without a model so they always do the same thing. */
const PREFLIGHT_FOCUS = [
    'mulai pomodoro' => ['mode' => 'focus', 'reply' => 'Membuka Focus dan memulai pomodoro 25 menit.'],
    'pomodoro' => ['mode' => 'focus', 'reply' => 'Membuka Focus dan memulai pomodoro 25 menit.'],
    'mulai fokus' => ['mode' => 'focus', 'reply' => 'Membuka Focus dan memulai pomodoro 25 menit.'],
    'istirahat pendek' => ['mode' => 'short', 'reply' => 'Membuka Focus dan memulai istirahat pendek 5 menit.'],
    'istirahat panjang' => ['mode' => 'long', 'reply' => 'Membuka Focus dan memulai istirahat panjang 15 menit.'],
];

function assistant_preflight_quick(PDO $db, int $threadId, array $config, string $message): ?array
{
    $text = rtrim(mb_strtolower(trim($message)), '.!? ');
    $writesNeedApproval = ($config['approval_mode'] ?? ASSISTANT_APPROVAL_ALL) === ASSISTANT_APPROVAL_ALL && !empty($config['confirm_mutations']);

    if (isset(PREFLIGHT_FOCUS[$text]) && assistant_tool_is_enabled('lifeos_app', $config)) {
        $focus = PREFLIGHT_FOCUS[$text];
        assistant_ui_push(['type' => 'focus', 'mode' => $focus['mode'], 'start' => true]);
        return preflight_finish($db, $threadId, $focus['reply'], 'lifeos_app');
    }

    if (isset(PREFLIGHT_ALIASES[$text]) && !$writesNeedApproval) {
        $alias = PREFLIGHT_ALIASES[$text];
        $result = assistant_run_tool('moneyline', ['action' => 'add', 'amount' => $alias['amount'], 'name' => $alias['name'], 'type' => 'Pengeluaran', 'category' => $alias['category'], 'wallet' => $alias['wallet']], $db, $config);
        if (!$result['ok']) return null;
        $reply = 'Tersimpan: ' . $alias['name'] . ' ' . preflight_rupiah($alias['amount']) . ' (Pengeluaran, ' . $alias['category'] . ', wallet ' . $alias['wallet'] . ').';
        return preflight_finish($db, $threadId, $reply, 'moneyline');
    }

    if (preflight_is_balance_query($message)) {
        $reply = preflight_balance_reply($db, $config, $message);
        if ($reply === null) return null;
        return preflight_finish($db, $threadId, $reply, 'moneyline');
    }
    return null;
}

/** $source is shown on the reply: 'shortcut' (plain rules) or 'jev' (Typesafe's reading wrote the entry). */
function preflight_finish(PDO $db, int $threadId, string $reply, string $tool, string $source = 'shortcut'): array
{
    $name = assistant_address($db);
    if ($name !== '') $reply = jev_address_reply($reply, $name);
    assistant_append($db, $threadId, 'assistant', $reply, null, null, null, $source);
    return ['status' => 'done', 'reply' => $reply, 'steps' => [['tool' => $tool, 'approved' => true, 'status' => 'ok', 'via' => 'shortcut']], 'pending' => assistant_pending_list($db, $threadId)];
}

/** Typesafe's reading of the message, or null when it is off, unconfigured or unreachable. */
function assistant_preflight_read(array $config, string $message): ?array
{
    $key = (string) ($config['typesafe_key'] ?? '');
    if ($key === '') return null;
    $answers = null;
    // One retry when the network blinks or Typesafe answers with a server error; a rejected key is not retried.
    for ($attempt = 0; $attempt < 2 && $answers === null; $attempt++) {
        try {
            $answers = typesafe_ask($key, ['message' => $message, 'wallets' => array_values(array_unique(array_column(PREFLIGHT_WALLETS, 1)))], preflight_questions(), $config['typesafe_http'] ?? null);
        } catch (TypesafeException $error) {
            $transient = str_starts_with($error->getMessage(), 'Could not reach') || str_contains($error->getMessage(), 'failed (5');
            if ($attempt === 0 && $transient) { usleep(400000); continue; }
            error_log('LifeOS preflight skipped: ' . $error->getMessage());
            return null;
        }
    }
    if ($answers === null) return null;
    $number = fn ($value) => is_int($value) || is_float($value) ? (float) $value : null;
    $intent = $answers['intent'] ?? [];
    $category = $answers['category'] ?? [];
    $read = [
        'intent' => is_string($intent['choice'] ?? null) ? $intent['choice'] : null,
        'confidence' => $number($intent['confidence'] ?? null),
        'transaction' => $number($answers['transaction_happened']['noul'] ?? null),
        'risk' => $number($answers['risk']['score'] ?? null),
        'category' => is_string($category['choice'] ?? null) && in_array($category['choice'], PREFLIGHT_CATEGORIES, true) && ($number($category['confidence'] ?? null) ?? 0) >= 0.5 ? $category['choice'] : null,
    ];
    return $read['intent'] !== null && $read['confidence'] !== null ? $read : null;
}

/** Fallback when Jev is unsure of the category. */
function preflight_category_guess(string $message): string
{
    $text = mb_strtolower($message);
    return match (true) {
        (bool) preg_match('/makan|jajan|kopi|kopken|minum/u', $text) => 'Makan',
        (bool) preg_match('/bensin|parkir|transport|ojek|gojek|grab|tol/u', $text) => 'Transport',
        (bool) preg_match('/belanja|beli/u', $text) => 'Belanja',
        (bool) preg_match('/tagihan|listrik|internet|pulsa|langganan/u', $text) => 'Tagihan',
        default => 'Lainnya',
    };
}

/**
 * Lending, covering and owing words. A message that has one is never logged straight to the
 * ledger as an expense, whatever Typesafe thinks: it belongs to the debts tool, which the
 * model chooses, and a debt logged as spending would move the balance the wrong way.
 */
function preflight_looks_like_debt(string $message): bool
{
    return preg_match('/\b(?:talangin|nalangin|nalangi|nombokin|pinjemin|minjemin|minjem|pinjam|meminjam|utang|ngutang|hutang|piutang|ngutangin|utangin|split\s*bill|patungan|bagi\s*tagihan)\b/iu', $message) === 1;
}

/**
 * Handles the message without a language model when Jev is confident it is a plain
 * ledger entry. Returns the finished turn, or null to let the assistant take over.
 *
 * @param array<string,mixed> $read from assistant_preflight_read
 * @return array{status:string, reply:string, steps:list<array>, pending:list}|null
 */
function assistant_preflight_direct(PDO $db, int $threadId, array $config, string $message, array $read): ?array
{
    // "najwa bayar 50rb jago" reads like an expense but is a debt payment: whatever Jev labelled it, a message that
    // parses as a debt is handled as one (or left to the model), and never written as spending.
    if (in_array($read['intent'], ['record_expense', 'record_income'], true) && jev_debt_parse($message) !== null) {
        return jev_direct_turn($db, $threadId, $config, $message, ['intent' => 'manage_debt'] + $read);
    }
    // Everything except a ledger entry: reads, page moves, notes, goals and habits.
    $handled = jev_direct_turn($db, $threadId, $config, $message, $read);
    if ($handled !== null) return $handled;
    if ($read['confidence'] < PREFLIGHT_MIN_INTENT_CONFIDENCE) return null;
    // "Ask before everything" means even a coffee waits for a click, which the
    // assistant's own loop already knows how to park.
    if (($config['approval_mode'] ?? ASSISTANT_APPROVAL_ALL) === ASSISTANT_APPROVAL_ALL && !empty($config['confirm_mutations'])) return null;
    if (!in_array($read['intent'], ['record_expense', 'record_income'], true)) return null;
    if (preflight_looks_like_debt($message)) return null;
    if (($read['transaction'] ?? 0.0) < PREFLIGHT_MIN_TRANSACTION) return null;
    if (($read['risk'] ?? 99.0) > PREFLIGHT_MAX_RISK) return null;
    $entry = preflight_parse_entry($message);
    // No wallet means the assistant should ask which one, not guess.
    if ($entry === null || $entry['wallet'] === '') return null;

    $income = $entry['income'] || $read['intent'] === 'record_income';
    $category = $income ? '' : ($read['category'] ?? preflight_category_guess($message));
    $input = ['action' => 'add', 'amount' => $entry['amount'], 'name' => $entry['name'], 'type' => $income ? 'Pemasukan' : 'Pengeluaran', 'wallet' => $entry['wallet']] + ($category !== '' ? ['category' => $category] : []);
    $result = assistant_run_tool('moneyline', $input, $db, $config);
    if (!$result['ok']) return null;

    $name = mb_strtoupper(mb_substr($entry['name'], 0, 1)) . mb_substr($entry['name'], 1);
    $reply = 'Tersimpan: ' . $name . ' ' . preflight_rupiah($entry['amount']) . ' (' . ($income ? 'Pemasukan' : 'Pengeluaran') . ($category !== '' ? ', ' . $category : '') . ', wallet ' . $entry['wallet'] . ').';
    $turn = preflight_finish($db, $threadId, $reply, 'moneyline', 'jev');
    $turn['steps'][0]['via'] = 'typesafe';
    return $turn;
}

/** Intents that have a tool of their own; the hint names it so the model does not log them as an expense. */
const PREFLIGHT_INTENT_TOOLS = ['manage_debt' => 'debts', 'manage_recurring' => 'recurring', 'track_package' => 'packages', 'create_schedule' => 'schedule', 'list_debts' => 'debts', 'list_recurring' => 'recurring', 'search_notes' => 'lifeos_notes', 'list_notes' => 'lifeos_notes', 'list_goals' => 'lifeos_goals', 'open_page' => 'lifeos_app', 'start_focus' => 'lifeos_app', 'create_note' => 'lifeos_notes', 'create_goal' => 'lifeos_goals', 'mark_habit' => 'lifeos_habits', 'undo_habit' => 'lifeos_habits', 'list_tasks' => 'lifeos_tasks', 'daily_summary' => 'lifeos_overview', 'list_habits' => 'lifeos_habits', 'list_schedule' => 'schedule', 'check_package' => 'packages', 'recent_transactions' => 'moneyline', 'complete_task' => 'lifeos_tasks', 'create_task' => 'lifeos_tasks', 'reconcile_balance' => 'moneyline', 'transfer_money' => 'moneyline'];

/** What the language model is told when it does take the message. */
function assistant_preflight_hint(array $read): string
{
    return '[Typesafe preflight, advisory only] intent=' . $read['intent'] . '; confidence=' . number_format((float) $read['confidence'], 2)
        . (isset(PREFLIGHT_INTENT_TOOLS[$read['intent']]) ? '; suggested_tool=' . PREFLIGHT_INTENT_TOOLS[$read['intent']] : '')
        . '; transaction=' . (isset($read['transaction']) ? number_format((float) $read['transaction'], 2) : 'n/a')
        . '; risk=' . (isset($read['risk']) ? number_format((float) $read['risk'], 2) : 'n/a')
        . ($read['category'] !== null ? '; category=' . $read['category'] : '')
        . '. Use it to route; the tools and rules above still decide. Do not write money entries if the wallet or amount is unclear.';
}

/**
 * When Jev cannot be reached (or has no key) a plain spending question is still answered by
 * rule, labelled Instant, so a network blink does not send "hari ini keluar berapa" to the model.
 */
function assistant_preflight_without_jev(PDO $db, int $threadId, array $config, string $message): ?array
{
    if (preg_match('/\d/u', $message) === 1) return null;
    $text = mb_strtolower($message);
    if (preg_match('/\b(?:keluar|ke luar|pengeluaran|abis|habis|jajan|belanja)\b/u', $text) !== 1 || preg_match('/\b(?:berapa|brp|total)\b/u', $text) !== 1) return null;
    $reply = preflight_spending_reply($db, $config, $message);
    return $reply === null ? null : preflight_finish($db, $threadId, $reply, 'moneyline');
}

/**
 * Runs the preflight for a freshly appended user message.
 *
 * @return array{turn:?array, hint:string}
 */
function assistant_preflight(PDO $db, int $threadId, array $config, string $message): array
{
    $quick = assistant_preflight_quick($db, $threadId, $config, $message);
    if ($quick !== null) return ['turn' => $quick, 'hint' => ''];
    $read = assistant_preflight_read($config, $message);
    if ($read === null) return ['turn' => assistant_preflight_without_jev($db, $threadId, $config, $message), 'hint' => ''];
    return ['turn' => assistant_preflight_direct($db, $threadId, $config, $message, $read), 'hint' => assistant_preflight_hint($read)];
}
