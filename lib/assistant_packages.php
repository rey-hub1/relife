<?php

declare(strict_types=1);

require_once __DIR__ . '/assistant_ledger.php';
require_once __DIR__ . '/waha_client.php';

/**
 * Package tracking by waybill number, the web counterpart of "Tool: Track Paket" and
 * "Sub: Sync Paket". Statuses come from the Binderbyte courier API, the same one the
 * WhatsApp bot uses. It has nothing to do with money.
 *
 * What differs on purpose: the bot messages a package's owner by itself whenever the status
 * changes. LifeOS never sends a WhatsApp message on its own, so the owner and their number
 * are kept and a ready-made message is returned when a status changes, but sending it is a
 * separate whatsapp call that the user approves.
 */
const PACKAGE_ACTIONS = ['add', 'check', 'list', 'done'];
const PACKAGE_COURIERS = [
    'jne' => 'JNE', 'jnt' => 'J&T', 'sicepat' => 'SiCepat', 'anteraja' => 'AnterAja', 'ninja' => 'Ninja', 'pos' => 'POS Indonesia', 'tiki' => 'TIKI',
    'wahana' => 'Wahana', 'lion' => 'Lion Parcel', 'ide' => 'ID Express', 'spx' => 'Shopee Express', 'sap' => 'SAP Express', 'jet' => 'JET Express',
    'rex' => 'REX', 'first' => 'First Logistics', 'indah' => 'Indah Cargo', 'rpx' => 'RPX', 'kgx' => 'KGXpress',
];
const PACKAGE_COURIER_ALIASES = [
    'jne express' => 'jne', 'jne reg' => 'jne', 'j&t' => 'jnt', 'jt' => 'jnt', 'jandt' => 'jnt', 'j and t' => 'jnt', 'jnt express' => 'jnt', 'j&t express' => 'jnt',
    'si cepat' => 'sicepat', 'anter aja' => 'anteraja', 'ar' => 'anteraja', 'ninja xpress' => 'ninja', 'ninjaxpress' => 'ninja', 'ninja express' => 'ninja',
    'pos indonesia' => 'pos', 'posind' => 'pos', 'pos ind' => 'pos', 'lion parcel' => 'lion', 'lionparcel' => 'lion',
    'id express' => 'ide', 'idexpress' => 'ide', 'idex' => 'ide', 'shopee' => 'spx', 'shopee express' => 'spx', 'spx express' => 'spx', 'shopeeexpress' => 'spx',
    'sap express' => 'sap', 'jet express' => 'jet', 'first logistics' => 'first', 'indah cargo' => 'indah', 'kgxpress' => 'kgx',
];
const BINDERBYTE_ENDPOINT = 'https://api.binderbyte.com/v1/track';

/** @return array{status:int, body:string} */
function binderbyte_http(string $method, string $url, array $headers, ?string $body): array
{
    $handle = curl_init($url);
    curl_setopt_array($handle, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 25,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_HTTPHEADER => array_merge(['Accept: application/json'], $headers),
        CURLOPT_USERAGENT => 'LifeOS assistant/1.0',
    ]);
    $response = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    if ($response === false) return ['status' => 0, 'body' => ''];
    return ['status' => $status, 'body' => (string) $response];
}

function assistant_packages(array $input, PDO $db, array $config): mixed
{
    $action = assistant_pick($input, 'action', PACKAGE_ACTIONS);
    return match ($action) {
        'add' => packages_add($db, $input),
        'list' => packages_list($db),
        'check' => packages_check($db, $config, $input),
        'done' => packages_done($db, $input),
    };
}

function packages_resi(mixed $value): string
{
    return strtoupper(preg_replace('/[\s-]+/', '', is_string($value) || is_numeric($value) ? (string) $value : '') ?? '');
}

function packages_courier(mixed $value): string
{
    $key = mb_strtolower(trim(preg_replace('/\s+/u', ' ', str_replace('.', '', is_string($value) ? $value : '')) ?? ''));
    if (isset(PACKAGE_COURIERS[$key])) return $key;
    return PACKAGE_COURIER_ALIASES[$key] ?? '';
}

function packages_active(PDO $db, string $resi = ''): array
{
    $query = $db->prepare('SELECT * FROM assistant_packages WHERE user_id = ?' . ($resi !== '' ? ' AND resi = ?' : '') . ' ORDER BY id');
    $query->execute(array_merge([life_os_user_id()], $resi !== '' ? [$resi] : []));
    return $query->fetchAll();
}

function packages_public(array $row): array
{
    $item = [
        'resi' => (string) $row['resi'], 'courier' => PACKAGE_COURIERS[$row['courier']] ?? strtoupper((string) $row['courier']), 'item' => (string) $row['item'],
        'status' => (string) $row['status'], 'last_update' => trim(((string) $row['last_date'] !== '' ? $row['last_date'] . ' - ' : '') . $row['last_desc']),
    ];
    if ((string) $row['owner_name'] !== '') $item['owner'] = (string) $row['owner_name'] . ((int) $row['notify_owner'] === 1 ? ' (number saved: +' . $row['owner_phone'] . ')' : ' (no number)');
    return $item;
}

function packages_add(PDO $db, array $input): array
{
    $resi = packages_resi($input['resi'] ?? '');
    if ($resi === '') throw new ApiException(422, 'validation_error', 'What is the waybill (resi) number?');
    $courier = packages_courier($input['courier'] ?? '');
    if ($courier === '') {
        throw new ApiException(422, 'validation_error', 'Which courier is it for ' . $resi . '? Ask the user; never guess from the number. Supported: ' . implode(', ', PACKAGE_COURIERS) . '.');
    }
    $existing = packages_active($db, $resi);
    if ($existing !== []) return ['saved' => false, 'already_tracked' => true, 'package' => packages_public($existing[0])];

    $ownerName = mb_substr(trim((string) ($input['ownerName'] ?? '')), 0, 160);
    $phoneRaw = trim((string) ($input['ownerPhone'] ?? ''));
    $ownerPhone = waha_phone($phoneRaw);
    if ($phoneRaw !== '' && ($ownerPhone === '' || !str_starts_with($ownerPhone, '628') || strlen($ownerPhone) < 11)) {
        throw new ApiException(422, 'validation_error', '"' . $phoneRaw . '" does not look like an Indonesian mobile number. Ask the user to write it in full, for example 081234567890.');
    }
    $item = mb_substr(trim((string) ($input['item'] ?? '')), 0, 160) ?: 'Paket';
    $now = api_now();
    $insert = $db->prepare('INSERT INTO assistant_packages (user_id, resi, courier, item, status, last_desc, last_date, owner_name, owner_phone, notify_owner, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $insert->execute([life_os_user_id(), $resi, $courier, $item, 'Menunggu', '', '', $ownerName, $ownerPhone, $ownerPhone !== '' ? 1 : 0, $now, $now]);
    return [
        'saved' => true, 'resi' => $resi, 'courier' => PACKAGE_COURIERS[$courier], 'item' => $item, 'owner' => $ownerName,
        'owner_number_saved' => $ownerPhone !== '' ? '+' . $ownerPhone : null,
        'note' => $ownerPhone !== '' ? 'Updates are NOT sent to the owner automatically. When a status changes, a message for them is offered and goes out only through the whatsapp tool after the user approves.' : 'Say "cek paket" to see the status now.',
    ];
}

function packages_list(PDO $db): array
{
    $rows = packages_active($db);
    return ['packages' => array_map('packages_public', $rows), 'note' => $rows === [] ? 'No packages are being tracked.' : 'Statuses are as of the last check. Use check to ask the courier now.'];
}

function packages_done(PDO $db, array $input): array
{
    $resi = packages_resi($input['resi'] ?? '');
    $rows = packages_active($db, $resi);
    if ($resi === '') {
        if (count($rows) > 1) throw new ApiException(422, 'validation_error', 'Which package? ' . count($rows) . ' are tracked: ' . implode(', ', array_map(fn ($row) => $row['resi'] . ' (' . $row['item'] . ')', $rows)) . '.');
    }
    if ($rows === []) return ['removed' => false, 'message' => $resi === '' ? 'No packages are being tracked.' : 'Resi ' . $resi . ' is not being tracked.'];
    $row = $rows[0];
    $delete = $db->prepare('DELETE FROM assistant_packages WHERE id = ? AND user_id = ?');
    $delete->execute([(int) $row['id'], life_os_user_id()]);
    return ['removed' => true, 'resi' => (string) $row['resi'], 'item' => (string) $row['item']];
}

/** One call to Binderbyte. The key is in the query string, so it is never allowed into a message. */
function packages_fetch(array $config, string $courier, string $resi): array
{
    $key = (string) ($config['binderbyte_key'] ?? '');
    if ($key === '') throw new ApiException(409, 'binderbyte_not_configured', 'Package status needs a Binderbyte API key. Add it in Settings → Assistant.');
    $http = $config['binderbyte_http'] ?? 'binderbyte_http';
    $response = $http('GET', BINDERBYTE_ENDPOINT . '?' . http_build_query(['api_key' => $key, 'courier' => $courier, 'awb' => $resi]), [], null);
    $data = json_decode($response['body'], true);
    if ($response['status'] === 200 && is_array($data) && (int) ($data['status'] ?? 0) === 200 && is_array($data['data']['summary'] ?? null)) return $data['data'];
    $why = is_array($data) ? (string) ($data['message'] ?? '') : '';
    if ($key !== '') $why = str_replace($key, '[key]', $why);
    return ['error' => $why !== '' ? mb_substr($why, 0, 200) : ($response['status'] === 0 ? 'The courier system could not be reached.' : 'The courier system returned an error (HTTP ' . $response['status'] . ').'), 'not_found' => (bool) preg_match('/not found|tidak ditemukan|tidak ada/i', $why)];
}

function packages_is_delivered(string $status, string $desc): bool
{
    return preg_match('/deliver|terkirim|completed|selesai/i', $status) === 1 || preg_match('/diterima oleh|diterima di alamat/i', $desc) === 1;
}

function packages_check(PDO $db, array $config, array $input): array
{
    $resi = packages_resi($input['resi'] ?? '');
    $rows = packages_active($db, $resi);
    if ($rows === []) return ['packages' => [], 'message' => $resi === '' ? 'No packages are being tracked.' : 'Resi ' . $resi . ' is not being tracked.'];
    $results = [];
    foreach ($rows as $row) {
        $result = packages_public($row);
        $data = packages_fetch($config, (string) $row['courier'], (string) $row['resi']);
        if (isset($data['error'])) {
            $result['checked'] = false;
            $result['problem'] = $data['not_found'] && (string) $row['status'] !== 'Menunggu' ? 'No new update from the courier yet.' : ($data['not_found'] ? 'The courier system does not know this resi yet.' : $data['error']);
            $results[] = $result;
            continue;
        }
        $summary = $data['summary'];
        $status = trim((string) ($summary['status'] ?? ''));
        // The newest history entry carries the latest description, location and time.
        $last = null;
        foreach ((array) ($data['history'] ?? []) as $event) {
            if (!is_array($event)) continue;
            if ($last === null || preg_replace('/\D/', '', (string) ($event['date'] ?? '')) > preg_replace('/\D/', '', (string) ($last['date'] ?? ''))) $last = $event;
        }
        $desc = trim((string) ($last['desc'] ?? $summary['desc'] ?? ''));
        $date = trim((string) ($last['date'] ?? $summary['date'] ?? ''));
        $location = trim((string) ($last['location'] ?? ''));
        $changed = $status !== (string) $row['status'] || $desc !== (string) $row['last_desc'];
        $delivered = packages_is_delivered($status, $desc);

        $result['checked'] = true;
        $result['status'] = $status !== '' ? $status : '-';
        $result['last_update'] = trim(($date !== '' ? $date . ' - ' : '') . $desc . ($location !== '' ? ' (' . $location . ')' : ''));
        $result['changed'] = $changed;
        $result['delivered'] = $delivered;
        if ($delivered) {
            // Delivered packages stop being tracked, as in the bot.
            $db->prepare('DELETE FROM assistant_packages WHERE id = ? AND user_id = ?')->execute([(int) $row['id'], life_os_user_id()]);
            $result['removed_from_tracking'] = true;
        } else {
            $db->prepare('UPDATE assistant_packages SET status = ?, last_desc = ?, last_date = ?, updated_at = ? WHERE id = ? AND user_id = ?')->execute([mb_substr($status, 0, 160), mb_substr($desc, 0, 500), mb_substr($date, 0, 40), api_now(), (int) $row['id'], life_os_user_id()]);
        }
        if ($changed && (int) $row['notify_owner'] === 1 && (string) $row['owner_phone'] !== '') {
            $result['owner_message'] = [
                'to' => '+' . $row['owner_phone'],
                'draft' => 'Halo' . ((string) $row['owner_name'] !== '' ? ' ' . $row['owner_name'] : '') . ', ada update paket kamu: ' . $row['item'] . ' (' . $result['courier'] . ' ' . $row['resi'] . '). Status: ' . $result['status'] . ($result['last_update'] !== '' ? '. ' . $result['last_update'] : '') . '.',
                'note' => 'Not sent. Offer it to the user; it goes out only if they ask, through the whatsapp tool.',
            ];
        }
        $results[] = $result;
    }
    return ['packages' => $results];
}
