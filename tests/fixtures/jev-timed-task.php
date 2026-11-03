<?php

declare(strict_types=1);

// Exercise the real Jev -> tool -> API -> persisted Kanban document path.
putenv('LIFEOS_TIMEZONE=UTC');
require_once dirname(__DIR__, 2) . '/lib/assistant.php';
$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec('CREATE TABLE app_state (user_id INTEGER NOT NULL, state_key TEXT NOT NULL, state_value TEXT NOT NULL, PRIMARY KEY (user_id, state_key))');
$GLOBALS['life_os_request_user_id'] = 1;
$board = ['activeBoardId' => 'b1', 'boards' => [['id' => 'b1', 'name' => 'Work', 'columns' => [['id' => 'c1', 'name' => 'To Do', 'cards' => []]]]]];
$insert = $db->prepare('INSERT INTO app_state VALUES (1, ?, ?)');
$insert->execute([KANBAN_KEY, json_encode($board, JSON_THROW_ON_ERROR)]);
$answer = jev_task_write($db, ['enabled_tools' => []], 'ingetin bayar wifi 2027-01-07 jam 15.30');
if ($answer === null) throw new RuntimeException('Jev did not create the task');
echo json_encode(['answer' => $answer, 'state' => (new StateStore($db))->get(KANBAN_KEY, [])], JSON_THROW_ON_ERROR);
