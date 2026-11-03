<?php
declare(strict_types=1);
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/films_secret.php';
life_os_require_auth();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');
try {
    $db = life_os_db();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET') life_os_json_reply(['hasKey' => films_secret($db) !== '']);
    if ($method !== 'POST') life_os_json_reply(['error' => 'Method not allowed'], 405);
    life_os_require_csrf(fn () => life_os_json_reply(['error' => 'Invalid request token'], 403));
    $body = json_decode((string) file_get_contents('php://input'), true);
    $key = is_array($body) && is_string($body['key'] ?? null) ? trim($body['key']) : '';
    if ($key === '' || strlen($key) > 500) life_os_json_reply(['error' => 'Enter a valid TMDB API key.'], 400);
    films_save_secret($db, $key);
    life_os_json_reply(['hasKey' => true]);
} catch (ApiException $error) {
    life_os_json_reply(['error' => $error->getMessage()], $error->status);
} catch (Throwable $error) {
    error_log('TMDB settings unavailable: ' . $error->getMessage());
    life_os_json_reply(['error' => 'Unable to save or read TMDB settings.'], 503);
}
