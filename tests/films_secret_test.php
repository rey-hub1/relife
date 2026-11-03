<?php
declare(strict_types=1);
putenv('LIFEOS_SECRET_KEY=films-test-key');
require_once dirname(__DIR__) . '/lib/films_secret.php';
$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$db->exec('CREATE TABLE app_state (user_id INTEGER NOT NULL, state_key TEXT NOT NULL, state_value TEXT NOT NULL, PRIMARY KEY(user_id,state_key))');
$GLOBALS['life_os_request_user_id'] = 1;
films_save_secret($db, 'example-tmdb-key');
$raw = (new StateStore($db))->raw(FILMS_SECRET_STATE_KEY);
if (!str_starts_with($raw, 'v1:') || str_contains($raw, 'example-tmdb-key') || films_secret($db) !== 'example-tmdb-key') throw new RuntimeException('Secret round trip failed');
$GLOBALS['life_os_request_user_id'] = 2;
if (films_secret($db) !== '') throw new RuntimeException('Secret leaked across users');
films_save_secret($db, 'second-user-key');
$GLOBALS['life_os_request_user_id'] = 1;
films_save_secret($db, 'replacement-key');
if (films_secret($db) !== 'replacement-key') throw new RuntimeException('Replacement failed');
$GLOBALS['life_os_request_user_id'] = 2;
if (films_secret($db) !== 'second-user-key') throw new RuntimeException('Replacement affected another user');
echo "Film secret encryption, replacement and isolation passed.\n";
