<?php
declare(strict_types=1);
require dirname(__DIR__) . "/db.php";
require dirname(__DIR__) . "/lib/assistant.php";
$GLOBALS["life_os_request_user_id"] = 1;
$db = life_os_db();
$c = assistant_config($db);
echo "provider=", $c["provider"], " model=", $c["model"], " baseUrl=", $c["baseUrl"], "\n";
echo "key len=", strlen($c["key"]), " configured=", var_export($c["configured"], true), "\n";
echo "notion token len=", strlen($c["notion_token"]), "\n";
$threadId = assistant_create_thread($db, "post-outage check");
assistant_append($db, $threadId, "user", "Balas satu kata: hidup");
try {
    $turn = assistant_run_turn($db, $threadId, $c);
    echo "TURN status=", $turn["status"], " reply=", substr($turn["reply"], 0, 200), "\n";
} catch (Throwable $e) {
    echo "TURN ERROR: ", get_class($e), ": ", $e->getMessage(), "\n";
}
$db->prepare("DELETE FROM assistant_threads WHERE id = ?")->execute([$threadId]);
