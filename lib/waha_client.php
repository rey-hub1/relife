<?php

declare(strict_types=1);

require_once __DIR__ . '/api_response.php';

/**
 * WAHA (WhatsApp HTTP API) client: the same gateway the WhatsApp n8n bot sends through.
 *
 * Only one thing is exposed, sending a text message, and only from code that has already
 * passed the assistant's approval gate. The API key rides in X-Api-Key and is scrubbed
 * from every error message.
 */
const WAHA_DEFAULT_SESSION = 'default';
const WAHA_MESSAGE_LIMIT = 4000;

final class WahaException extends RuntimeException
{
}

/** @return array{status:int, body:string} */
function waha_http(string $method, string $url, array $headers, ?string $body): array
{
    $handle = curl_init($url);
    curl_setopt_array($handle, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_HTTPHEADER => array_merge(['Accept: application/json', 'Content-Type: application/json'], $headers),
        CURLOPT_USERAGENT => 'LifeOS assistant/1.0',
        CURLOPT_POSTFIELDS => $body ?? '',
    ]);
    $response = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    if ($response === false) throw new WahaException('Could not reach WAHA. Check the address and that the gateway is running.');
    return ['status' => $status, 'body' => (string) $response];
}

/** https:// anywhere, http:// only for a gateway on this machine; no credentials or query in the address. */
function waha_base_url(string $url): string
{
    $url = rtrim(trim($url), '/');
    $parts = parse_url($url);
    $host = strtolower($parts['host'] ?? '');
    $local = in_array($host, ['localhost', '127.0.0.1', '[::1]'], true);
    if (!$parts || !in_array($parts['scheme'] ?? '', ['https', 'http'], true) || $host === '' || isset($parts['user']) || isset($parts['query']) || isset($parts['fragment'])
        || (($parts['scheme'] ?? '') === 'http' && !$local) || strlen($url) > 255) {
        throw new ApiException(422, 'validation_error', 'Use an https:// WAHA address (http:// only for a gateway on this machine).');
    }
    return $url;
}

/** Digits only, in the 62... form. Anything that cannot be a phone number becomes ''. */
function waha_phone(mixed $raw): string
{
    $digits = preg_replace('/[^0-9]/', '', is_scalar($raw) ? (string) $raw : '') ?? '';
    if ($digits === '') return '';
    if (str_starts_with($digits, '0')) $digits = '62' . substr($digits, 1);
    elseif (str_starts_with($digits, '8')) $digits = '62' . $digits;
    return strlen($digits) >= 10 && strlen($digits) <= 15 ? $digits : '';
}

/** The digits of a number or a chat id such as 123456789012345@lid, for comparing two of them. */
function waha_digits(mixed $raw): string
{
    return preg_replace('/[^0-9]/', '', is_string($raw) ? explode('@', $raw)[0] : '') ?? '';
}

/**
 * Sends one text message and returns WAHA's reply.
 *
 * @param array{waha_url?:string, waha_session?:string, waha_key?:string, waha_http?:callable} $config
 * @return array<string,mixed>
 */
function waha_send_text(array $config, string $chatId, string $text): array
{
    $url = trim((string) ($config['waha_url'] ?? ''));
    if ($url === '') throw new ApiException(409, 'waha_not_configured', 'WhatsApp is not connected. Add the WAHA address in Settings → Assistant.');
    $text = trim($text);
    if ($text === '') throw new ApiException(422, 'validation_error', 'message is required.');
    if (mb_strlen($text) > WAHA_MESSAGE_LIMIT) throw new ApiException(422, 'validation_error', 'That message is too long to send.');
    $key = (string) ($config['waha_key'] ?? '');
    $http = $config['waha_http'] ?? 'waha_http';
    $session = trim((string) ($config['waha_session'] ?? '')) ?: WAHA_DEFAULT_SESSION;
    $payload = json_encode(['chatId' => $chatId, 'text' => $text, 'session' => $session], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    try {
        $response = $http('POST', waha_base_url($url) . '/api/sendText', $key === '' ? [] : ['X-Api-Key: ' . $key], $payload);
    } catch (WahaException $error) {
        throw new ApiException(502, 'waha_failed', $error->getMessage());
    }
    $data = json_decode($response['body'], true);
    if ($response['status'] < 200 || $response['status'] >= 300) {
        $detail = is_array($data) ? (string) ($data['message'] ?? $data['error'] ?? '') : '';
        if ($key !== '') $detail = str_replace($key, '[key]', $detail);
        $reason = match ($response['status']) {
            401, 403 => 'WAHA rejected the API key.',
            404 => 'WAHA could not find that session or endpoint.',
            default => 'WAHA returned an error (HTTP ' . $response['status'] . ').',
        };
        throw new ApiException(502, 'waha_failed', $reason . ($detail !== '' ? ' ' . mb_substr(trim($detail), 0, 200) : ''));
    }
    return is_array($data) ? $data : [];
}
