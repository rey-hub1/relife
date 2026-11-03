<?php
declare(strict_types=1);
require_once __DIR__ . '/secret_box.php';
require_once __DIR__ . '/state_store.php';
const FILMS_SECRET_STATE_KEY = 'private_tmdb_secret_v1';
function films_secret(PDO $db): string
{
    $sealed = (new StateStore($db))->raw(FILMS_SECRET_STATE_KEY);
    $saved = $sealed ? secret_box_open($sealed, 'lifeos-assistant|' . life_os_user_id() . '|tmdb') : null;
    return $saved ?: (string) life_os_setting('tmdb_api_key', 'LIFEOS_TMDB_API_KEY', '');
}
function films_save_secret(PDO $db, string $key): void
{
    $store = new StateStore($db);
    $raw = $store->raw(FILMS_SECRET_STATE_KEY);
    $store->compareAndSwap(FILMS_SECRET_STATE_KEY, secret_box_seal($key, 'lifeos-assistant|' . life_os_user_id() . '|tmdb'), $raw === null ? null : hash('sha256', $raw));
}
