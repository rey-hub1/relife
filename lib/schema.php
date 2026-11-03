<?php
declare(strict_types=1);

const LIFE_OS_SCHEMA_VERSION = 11;

function life_os_schema_version(PDO $db): int {
    try { return (int) $db->query('SELECT MAX(version) FROM schema_migrations')->fetchColumn(); }
    catch (PDOException $error) {
        if ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql') {
            if ($error->getCode() === '42P01') return 0;
        } else {
            if ((int) ($error->errorInfo[1] ?? 0) === 1146) return 0;
        }
        throw $error;
    }
}

/** On current installs this does one SELECT; migrations are non-destructive. */
function life_os_migrate(PDO $db): int {
    $current = life_os_schema_version($db);
    if ($current > LIFE_OS_SCHEMA_VERSION) throw new RuntimeException('Database schema is newer than this application.');
    if ($current === LIFE_OS_SCHEMA_VERSION) return 0;

    $driver = $db->getAttribute(PDO::ATTR_DRIVER_NAME);
    if ($driver === 'pgsql') {
        $dbName = (string) $db->query('SELECT current_database()')->fetchColumn();
        $lockKey = crc32('lifeos_schema_' . $dbName);
        $db->prepare('SELECT pg_advisory_lock(?)')->execute([$lockKey]);
        try {
            $db->exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INT PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');
            $current = life_os_schema_version($db);
            if ($current < LIFE_OS_SCHEMA_VERSION) {
                life_os_schema_pgsql_init($db);
                $db->prepare('INSERT INTO schema_migrations (version) VALUES (?) ON CONFLICT (version) DO NOTHING')->execute([LIFE_OS_SCHEMA_VERSION]);
                return LIFE_OS_SCHEMA_VERSION - $current;
            }
            return 0;
        } finally {
            $db->prepare('SELECT pg_advisory_unlock(?)')->execute([$lockKey]);
        }
    }

    $lock = 'lifeos_schema_' . substr(hash('sha256', (string) $db->query('SELECT DATABASE()')->fetchColumn()), 0, 32);
    $statement = $db->prepare('SELECT GET_LOCK(?, 30)'); $statement->execute([$lock]);
    if ((int) $statement->fetchColumn() !== 1) throw new RuntimeException('Database migration lock unavailable.');
    try {
        $db->exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INT UNSIGNED PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB');
        $current = life_os_schema_version($db);
        $applied = 0;
        foreach ([1 => 'life_os_schema_initial', 2 => 'life_os_schema_upgrade', 3 => 'life_os_schema_users', 4 => 'life_os_schema_mail', 5 => 'life_os_schema_chat', 6 => 'life_os_schema_typesafe', 7 => 'life_os_schema_ops', 8 => 'life_os_schema_source', 9 => 'life_os_schema_habit_notion', 10 => 'life_os_schema_habit_notion_state', 11 => 'life_os_schema_habit_repeat'] as $version => $migration) {
            if ($version <= $current) continue;
            $migration($db);
            $db->prepare('INSERT INTO schema_migrations (version) VALUES (?)')->execute([$version]);
            $applied++;
        }
        return $applied;
    } finally {
        $release = $db->prepare('SELECT RELEASE_LOCK(?)'); $release->execute([$lock]);
    }
}

function life_os_schema_pgsql_init(PDO $db): void
{
    $db->exec("
        CREATE TABLE IF NOT EXISTS app_credentials (
            credential_id SMALLINT PRIMARY KEY,
            username VARCHAR(190) NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS app_users (
            id SERIAL PRIMARY KEY,
            username VARCHAR(190) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            role VARCHAR(20) NOT NULL DEFAULT 'admin',
            active SMALLINT NOT NULL DEFAULT 1,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS login_throttle (
            throttle_key CHAR(64) PRIMARY KEY,
            failures INT NOT NULL,
            first_failure_at INT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS categories (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            name VARCHAR(60) NOT NULL,
            created_at VARCHAR(30) NOT NULL,
            UNIQUE(user_id, name)
        );
        CREATE TABLE IF NOT EXISTS habits (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            name VARCHAR(80) NOT NULL,
            category VARCHAR(60) NOT NULL DEFAULT '',
            color VARCHAR(20) NOT NULL DEFAULT '#64748b',
            icon VARCHAR(16) NOT NULL DEFAULT '✓',
            created_at VARCHAR(30) NOT NULL,
            archived SMALLINT NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_habits_category ON habits (category);
        CREATE INDEX IF NOT EXISTS idx_habits_user ON habits (user_id);
        ALTER TABLE habits ADD COLUMN IF NOT EXISTS repeat_kind VARCHAR(8) NOT NULL DEFAULT 'daily';
        ALTER TABLE habits ADD COLUMN IF NOT EXISTS repeat_days VARCHAR(20) NOT NULL DEFAULT '';
        ALTER TABLE habits ADD COLUMN IF NOT EXISTS repeat_every SMALLINT NOT NULL DEFAULT 1;
        CREATE TABLE IF NOT EXISTS habit_logs (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            habit_id BIGINT NOT NULL,
            log_date DATE NOT NULL,
            done SMALLINT NOT NULL DEFAULT 1,
            created_at VARCHAR(30) NOT NULL,
            UNIQUE(habit_id, log_date),
            CONSTRAINT fk_habit_logs_habit FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_logs_date ON habit_logs (log_date);
        CREATE INDEX IF NOT EXISTS idx_logs_user ON habit_logs (user_id);
        CREATE TABLE IF NOT EXISTS habit_notion_pages (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            habit_id BIGINT NOT NULL,
            log_date DATE NOT NULL,
            page_id VARCHAR(64) NOT NULL DEFAULT '',
            status VARCHAR(8) NOT NULL DEFAULT 'synced',
            created_at BIGINT NOT NULL,
            UNIQUE(user_id, habit_id, log_date)
        );
        CREATE INDEX IF NOT EXISTS idx_habit_notion_status ON habit_notion_pages (user_id, status);
        ALTER TABLE habit_notion_pages ADD COLUMN IF NOT EXISTS synced_title VARCHAR(255) NOT NULL DEFAULT '';
        ALTER TABLE habit_notion_pages ADD COLUMN IF NOT EXISTS synced_done SMALLINT NOT NULL DEFAULT 0;
        CREATE TABLE IF NOT EXISTS app_state (
            user_id INT NOT NULL DEFAULT 1,
            state_key VARCHAR(80) NOT NULL,
            state_value TEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY(user_id, state_key)
        );
        CREATE TABLE IF NOT EXISTS card_attachments (
            attachment_id CHAR(32) PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            board_id VARCHAR(100) NOT NULL,
            card_id VARCHAR(100) NOT NULL,
            filename VARCHAR(255) NOT NULL,
            byte_size BIGINT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_attachment_card ON card_attachments (board_id, card_id);
        CREATE INDEX IF NOT EXISTS idx_attachment_user ON card_attachments (user_id);
        CREATE TABLE IF NOT EXISTS mail_accounts (
            user_id INT PRIMARY KEY,
            imap_host VARCHAR(253) NOT NULL,
            imap_user VARCHAR(255) NOT NULL,
            imap_secret TEXT NOT NULL,
            ai_provider VARCHAR(32) NOT NULL DEFAULT '',
            ai_model VARCHAR(200) NOT NULL DEFAULT '',
            ai_base_url VARCHAR(255) NOT NULL DEFAULT '',
            ai_secret TEXT NULL,
            inbox_json TEXT NULL,
            inbox_at INT NULL,
            digest_attempt_at INT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS mail_digests (
            user_id INT NOT NULL,
            digest_date DATE NOT NULL,
            summary TEXT NOT NULL,
            message_count INT NOT NULL,
            total_count INT NOT NULL,
            model VARCHAR(200) NOT NULL DEFAULT '',
            created_at INT NOT NULL,
            PRIMARY KEY (user_id, digest_date)
        );
        CREATE TABLE IF NOT EXISTS assistant_threads (
            id SERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            title VARCHAR(160) NOT NULL DEFAULT '',
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_threads_user ON assistant_threads (user_id, updated_at DESC);
        CREATE TABLE IF NOT EXISTS assistant_messages (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            thread_id INT NOT NULL,
            role VARCHAR(16) NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            tool_calls TEXT NULL,
            tool_call_id VARCHAR(120) NULL,
            tool_name VARCHAR(120) NULL,
            created_at BIGINT NOT NULL,
            CONSTRAINT fk_assistant_messages_thread FOREIGN KEY (thread_id) REFERENCES assistant_threads(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_messages_thread ON assistant_messages (thread_id, id);
        CREATE TABLE IF NOT EXISTS assistant_settings (
            user_id INT PRIMARY KEY,
            provider VARCHAR(32) NOT NULL DEFAULT '',
            model VARCHAR(200) NOT NULL DEFAULT '',
            base_url VARCHAR(255) NOT NULL DEFAULT '',
            api_secret TEXT NULL,
            n8n_url VARCHAR(255) NOT NULL DEFAULT '',
            n8n_secret TEXT NULL,
            notion_secret TEXT NULL,
            typesafe_secret TEXT NULL,
            waha_url VARCHAR(255) NOT NULL DEFAULT '',
            waha_session VARCHAR(64) NOT NULL DEFAULT '',
            waha_secret TEXT NULL,
            waha_owner VARCHAR(64) NOT NULL DEFAULT '',
            binderbyte_secret TEXT NULL,
            notion_version VARCHAR(32) NOT NULL DEFAULT '2025-09-03',
            system_prompt TEXT NOT NULL DEFAULT '',
            enabled_tools TEXT NOT NULL DEFAULT '',
            confirm_mutations SMALLINT NOT NULL DEFAULT 1,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS assistant_pending (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            thread_id INT NOT NULL,
            tool_call_id VARCHAR(120) NOT NULL,
            tool_name VARCHAR(120) NOT NULL,
            arguments TEXT NOT NULL DEFAULT '',
            created_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_pending_thread ON assistant_pending (thread_id, id);
        ALTER TABLE assistant_messages ADD COLUMN IF NOT EXISTS source VARCHAR(16) NULL;
        ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS typesafe_secret TEXT NULL;
        ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS waha_url VARCHAR(255) NOT NULL DEFAULT '';
        ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS waha_session VARCHAR(64) NOT NULL DEFAULT '';
        ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS waha_secret TEXT NULL;
        ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS waha_owner VARCHAR(64) NOT NULL DEFAULT '';
        ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS binderbyte_secret TEXT NULL;
        CREATE TABLE IF NOT EXISTS assistant_debts (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            person VARCHAR(160) NOT NULL,
            person_key VARCHAR(160) NOT NULL,
            phone VARCHAR(32) NOT NULL DEFAULT '',
            direction VARCHAR(16) NOT NULL,
            amount BIGINT NOT NULL,
            original_amount BIGINT NOT NULL,
            note VARCHAR(160) NOT NULL DEFAULT '',
            due_date VARCHAR(10) NOT NULL DEFAULT '',
            wallet VARCHAR(64) NOT NULL DEFAULT '',
            status VARCHAR(8) NOT NULL DEFAULT 'open',
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_debts_person ON assistant_debts (user_id, person_key, status);
        CREATE TABLE IF NOT EXISTS assistant_recurring (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            name VARCHAR(160) NOT NULL,
            name_key VARCHAR(160) NOT NULL,
            amount BIGINT NOT NULL DEFAULT 0,
            wallet VARCHAR(64) NOT NULL,
            category VARCHAR(64) NOT NULL DEFAULT 'Tagihan',
            day_of_month SMALLINT NOT NULL,
            active SMALLINT NOT NULL DEFAULT 1,
            last_charged VARCHAR(7) NOT NULL DEFAULT '',
            created_at BIGINT NOT NULL,
            UNIQUE (user_id, name_key)
        );
        CREATE TABLE IF NOT EXISTS assistant_packages (
            id BIGSERIAL PRIMARY KEY,
            user_id INT NOT NULL DEFAULT 1,
            resi VARCHAR(64) NOT NULL,
            courier VARCHAR(32) NOT NULL,
            item VARCHAR(160) NOT NULL DEFAULT 'Paket',
            status VARCHAR(160) NOT NULL DEFAULT 'Menunggu',
            last_desc VARCHAR(500) NOT NULL DEFAULT '',
            last_date VARCHAR(40) NOT NULL DEFAULT '',
            owner_name VARCHAR(160) NOT NULL DEFAULT '',
            owner_phone VARCHAR(32) NOT NULL DEFAULT '',
            notify_owner SMALLINT NOT NULL DEFAULT 0,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL,
            UNIQUE (user_id, resi)
        );
    ");

    $freshHabits = (int) $db->query("SELECT COUNT(*) FROM habits")->fetchColumn() === 0;
    life_os_initialize_credentials($db, life_os_config());
    $db->exec("INSERT INTO app_users(id, username, password_hash, role)
        SELECT 1, username, password_hash, 'admin' FROM app_credentials WHERE credential_id = 1
        ON CONFLICT (id) DO NOTHING");

    if ($freshHabits) {
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $db->beginTransaction();
        try {
            $category = $db->prepare('INSERT INTO categories(user_id, name, created_at) VALUES (1, ?, ?) ON CONFLICT (user_id, name) DO NOTHING');
            $habit = $db->prepare('INSERT INTO habits(user_id, name, category, color, icon, created_at) VALUES (1, ?, ?, ?, ?, ?)');
            foreach ([['Deep work','Focus','#8b5cf6','◈'],['Exercise','Health','#10b981','◆'],['Reading','Learning','#f59e0b','◇']] as [$name,$group,$color,$icon]) {
                $category->execute([$group,$now]);
                $habit->execute([$name,$group,$color,$icon,$now]);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
    }
}

/** Mail credentials live only in these server-side tables, never in app_state documents. */
function life_os_schema_mail(PDO $db): void
{
    $db->exec("CREATE TABLE IF NOT EXISTS mail_accounts (
        user_id INT UNSIGNED PRIMARY KEY,
        imap_host VARCHAR(253) NOT NULL,
        imap_user VARCHAR(255) NOT NULL,
        imap_secret TEXT NOT NULL,
        ai_provider VARCHAR(32) NOT NULL DEFAULT '',
        ai_model VARCHAR(200) NOT NULL DEFAULT '',
        ai_base_url VARCHAR(255) NOT NULL DEFAULT '',
        ai_secret TEXT NULL,
        inbox_json MEDIUMTEXT NULL,
        inbox_at INT UNSIGNED NULL,
        digest_attempt_at INT UNSIGNED NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS mail_digests (
        user_id INT UNSIGNED NOT NULL,
        digest_date DATE NOT NULL,
        summary MEDIUMTEXT NOT NULL,
        message_count INT UNSIGNED NOT NULL,
        total_count INT UNSIGNED NOT NULL,
        model VARCHAR(200) NOT NULL DEFAULT '',
        created_at INT UNSIGNED NOT NULL,
        PRIMARY KEY (user_id, digest_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}

/** Idempotent DDL permits resuming a partially applied MySQL migration. */
function life_os_schema_users(PDO $db): void
{
    $db->exec("CREATE TABLE IF NOT EXISTS app_users (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(190) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role ENUM('admin','user') NOT NULL DEFAULT 'admin',
        active TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin");
    $db->exec("INSERT IGNORE INTO app_users(id, username, password_hash, role)
        SELECT 1, username, password_hash, 'admin' FROM app_credentials WHERE credential_id = 1");
    if (!$db->query('SELECT 1 FROM app_users WHERE id = 1')->fetchColumn()) throw new RuntimeException('Original account is required for migration.');
    foreach (['app_state','habits','habit_logs','categories','card_attachments'] as $table) {
        $column = $db->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
        $column->execute([$table, 'user_id']);
        if (!(int) $column->fetchColumn()) $db->exec('ALTER TABLE `' . $table . '` ADD COLUMN user_id INT UNSIGNED NOT NULL DEFAULT 1');
        $index = $db->prepare('SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?');
        $index->execute([$table, 'idx_user']);
        if (!(int) $index->fetchColumn()) $db->exec('ALTER TABLE `' . $table . '` ADD INDEX idx_user(user_id)');
    }
    $primary = $db->query("SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'app_state' AND index_name = 'PRIMARY'")->fetchColumn();
    if ($primary !== 'user_id,state_key') $db->exec('ALTER TABLE app_state DROP PRIMARY KEY, ADD PRIMARY KEY(user_id, state_key)');
    $unique = $db->query("SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'categories' AND index_name = 'name'")->fetchColumn();
    if ($unique !== 'user_id,name') $db->exec('ALTER TABLE categories DROP INDEX name, ADD UNIQUE KEY name(user_id, name)');
}

function life_os_schema_upgrade(PDO $db): void {
    // Also supports installations that used the earlier migration prototype.
    $db->exec('CREATE TABLE IF NOT EXISTS login_throttle (throttle_key CHAR(64) PRIMARY KEY, failures INT UNSIGNED NOT NULL, first_failure_at INT UNSIGNED NOT NULL) ENGINE=InnoDB');
    $db->prepare("INSERT IGNORE INTO categories(name, created_at) SELECT DISTINCT category, ? FROM habits WHERE TRIM(category) != ''")->execute([gmdate('Y-m-d\TH:i:s\Z')]);
}

function life_os_schema_initial(PDO $db): void
{
    $freshHabits = (int) $db->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'habits'")->fetchColumn() === 0;
    $db->exec('CREATE TABLE IF NOT EXISTS app_state (
        state_key VARCHAR(80) PRIMARY KEY,
        state_value LONGTEXT NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $db->exec('CREATE TABLE IF NOT EXISTS app_credentials (
        credential_id TINYINT UNSIGNED PRIMARY KEY,
        username VARCHAR(190) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $db->exec('CREATE TABLE IF NOT EXISTS login_throttle (
        throttle_key CHAR(64) PRIMARY KEY,
        failures INT UNSIGNED NOT NULL,
        first_failure_at INT UNSIGNED NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    life_os_initialize_credentials($db, life_os_config());
    $db->exec("CREATE TABLE IF NOT EXISTS categories (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(60) NOT NULL UNIQUE,
        created_at VARCHAR(30) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS habits (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        category VARCHAR(60) NOT NULL DEFAULT '',
        color VARCHAR(20) NOT NULL DEFAULT '#64748b',
        icon VARCHAR(16) NOT NULL DEFAULT '✓',
        created_at VARCHAR(30) NOT NULL,
        archived TINYINT(1) NOT NULL DEFAULT 0,
        INDEX idx_habits_category (category)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS habit_logs (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        habit_id BIGINT UNSIGNED NOT NULL,
        log_date DATE NOT NULL,
        done TINYINT(1) NOT NULL DEFAULT 1,
        created_at VARCHAR(30) NOT NULL,
        UNIQUE KEY unique_habit_date (habit_id, log_date),
        INDEX idx_logs_date (log_date),
        CONSTRAINT fk_habit_logs_habit FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec('CREATE TABLE IF NOT EXISTS card_attachments (
        attachment_id CHAR(32) PRIMARY KEY,
        board_id VARCHAR(100) NOT NULL,
        card_id VARCHAR(100) NOT NULL,
        filename VARCHAR(255) NOT NULL,
        byte_size BIGINT UNSIGNED NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_attachment_card (board_id, card_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    // Existing empty installations stay empty; defaults belong only to first setup.
    if ($freshHabits) {
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $db->beginTransaction();
        try {
            $category = $db->prepare('INSERT IGNORE INTO categories(name, created_at) VALUES (?, ?)');
            $habit = $db->prepare('INSERT INTO habits(name, category, color, icon, created_at) VALUES (?, ?, ?, ?, ?)');
            foreach ([['Deep work','Focus','#8b5cf6','◈'],['Exercise','Health','#10b981','◆'],['Reading','Learning','#f59e0b','◇']] as [$name,$group,$color,$icon]) {
                $category->execute([$group,$now]);
                $habit->execute([$name,$group,$color,$icon,$now]);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
    }
}


/** Assistant chat: threads, transcript and per-user provider/integration settings. */
function life_os_schema_chat(PDO $db): void
{
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_threads (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        title VARCHAR(160) NOT NULL DEFAULT '',
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        INDEX idx_assistant_threads_user (user_id, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_messages (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        thread_id BIGINT UNSIGNED NOT NULL,
        role VARCHAR(16) NOT NULL,
        content MEDIUMTEXT NOT NULL,
        tool_calls MEDIUMTEXT NULL,
        tool_call_id VARCHAR(120) NULL,
        tool_name VARCHAR(120) NULL,
        created_at BIGINT UNSIGNED NOT NULL,
        INDEX idx_assistant_messages_thread (thread_id, id),
        CONSTRAINT fk_assistant_messages_thread FOREIGN KEY (thread_id) REFERENCES assistant_threads(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_settings (
        user_id INT UNSIGNED PRIMARY KEY,
        provider VARCHAR(32) NOT NULL DEFAULT '',
        model VARCHAR(200) NOT NULL DEFAULT '',
        base_url VARCHAR(255) NOT NULL DEFAULT '',
        api_secret TEXT NULL,
        n8n_url VARCHAR(255) NOT NULL DEFAULT '',
        n8n_secret TEXT NULL,
        notion_secret TEXT NULL,
        notion_version VARCHAR(32) NOT NULL DEFAULT '2025-09-03',
        system_prompt TEXT NOT NULL,
        enabled_tools TEXT NOT NULL,
        confirm_mutations TINYINT(1) NOT NULL DEFAULT 1,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_pending (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        thread_id BIGINT UNSIGNED NOT NULL,
        tool_call_id VARCHAR(120) NOT NULL,
        tool_name VARCHAR(120) NOT NULL,
        arguments MEDIUMTEXT NOT NULL,
        created_at BIGINT UNSIGNED NOT NULL,
        INDEX idx_assistant_pending_thread (thread_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}

/** Typesafe AI key for the assistant's preflight, sealed like the other integration secrets. */
function life_os_schema_typesafe(PDO $db): void
{
    $column = $db->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
    $column->execute(['assistant_settings', 'typesafe_secret']);
    if (!(int) $column->fetchColumn()) $db->exec('ALTER TABLE assistant_settings ADD COLUMN typesafe_secret TEXT NULL AFTER notion_secret');
}

/** Which engine wrote an assistant reply: shortcut, jev, llm or jev+llm. */
function life_os_schema_source(PDO $db): void
{
    $column = $db->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
    $column->execute(['assistant_messages', 'source']);
    if (!(int) $column->fetchColumn()) $db->exec('ALTER TABLE assistant_messages ADD COLUMN source VARCHAR(16) NULL AFTER tool_name');
}

/**
 * Which Notion page holds each habit's row for a day (tools/sync-habits-notion.php). It has no
 * foreign key to habits on purpose: when a habit is deleted its page id must outlive it, so
 * today's page can still be sent to the Notion trash.
 */
function life_os_schema_habit_notion(PDO $db): void
{
    $db->exec("CREATE TABLE IF NOT EXISTS habit_notion_pages (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        habit_id BIGINT UNSIGNED NOT NULL,
        log_date DATE NOT NULL,
        page_id VARCHAR(64) NOT NULL DEFAULT '',
        status VARCHAR(8) NOT NULL DEFAULT 'synced',
        created_at BIGINT UNSIGNED NOT NULL,
        UNIQUE KEY uniq_habit_notion_day (user_id, habit_id, log_date),
        INDEX idx_habit_notion_status (user_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}

/** How often a habit is due: every day, on chosen weekdays (1 = Monday), or every N days from the day it was made. */
function life_os_schema_habit_repeat(PDO $db): void
{
    $column = $db->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
    foreach (['repeat_kind' => "VARCHAR(8) NOT NULL DEFAULT 'daily'", 'repeat_days' => "VARCHAR(20) NOT NULL DEFAULT ''", 'repeat_every' => 'SMALLINT NOT NULL DEFAULT 1'] as $name => $definition) {
        $column->execute(['habits', $name]);
        if (!(int) $column->fetchColumn()) $db->exec('ALTER TABLE habits ADD COLUMN ' . $name . ' ' . $definition);
    }
}

/** What each Notion habit row was last told (title and Done), so an unchanged row is not written again. */
function life_os_schema_habit_notion_state(PDO $db): void
{
    $column = $db->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
    foreach (['synced_title' => "VARCHAR(255) NOT NULL DEFAULT ''", 'synced_done' => 'TINYINT NOT NULL DEFAULT 0'] as $name => $definition) {
        $column->execute(['habit_notion_pages', $name]);
        if (!(int) $column->fetchColumn()) $db->exec('ALTER TABLE habit_notion_pages ADD COLUMN ' . $name . ' ' . $definition);
    }
}

/**
 * Debts, recurring bills and tracked packages, plus the WAHA (WhatsApp) connection and the
 * Binderbyte courier key. The two keys are sealed like every other assistant secret; the
 * WAHA address, session and the user's own number are plain because they are not secret.
 */
function life_os_schema_ops(PDO $db): void
{
    $column = $db->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
    foreach ([
        'waha_url' => "VARCHAR(255) NOT NULL DEFAULT ''",
        'waha_session' => "VARCHAR(64) NOT NULL DEFAULT ''",
        'waha_secret' => 'TEXT NULL',
        'waha_owner' => "VARCHAR(64) NOT NULL DEFAULT ''",
        'binderbyte_secret' => 'TEXT NULL',
    ] as $name => $definition) {
        $column->execute(['assistant_settings', $name]);
        if (!(int) $column->fetchColumn()) $db->exec('ALTER TABLE assistant_settings ADD COLUMN ' . $name . ' ' . $definition);
    }
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_debts (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        person VARCHAR(160) NOT NULL,
        person_key VARCHAR(160) NOT NULL,
        phone VARCHAR(32) NOT NULL DEFAULT '',
        direction VARCHAR(16) NOT NULL,
        amount BIGINT NOT NULL,
        original_amount BIGINT NOT NULL,
        note VARCHAR(160) NOT NULL DEFAULT '',
        due_date VARCHAR(10) NOT NULL DEFAULT '',
        wallet VARCHAR(64) NOT NULL DEFAULT '',
        status VARCHAR(8) NOT NULL DEFAULT 'open',
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        INDEX idx_assistant_debts_person (user_id, person_key, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_recurring (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        name VARCHAR(160) NOT NULL,
        name_key VARCHAR(160) NOT NULL,
        amount BIGINT NOT NULL DEFAULT 0,
        wallet VARCHAR(64) NOT NULL,
        category VARCHAR(64) NOT NULL DEFAULT 'Tagihan',
        day_of_month TINYINT UNSIGNED NOT NULL,
        active TINYINT(1) NOT NULL DEFAULT 1,
        last_charged VARCHAR(7) NOT NULL DEFAULT '',
        created_at BIGINT UNSIGNED NOT NULL,
        UNIQUE KEY uniq_assistant_recurring_name (user_id, name_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS assistant_packages (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL DEFAULT 1,
        resi VARCHAR(64) NOT NULL,
        courier VARCHAR(32) NOT NULL,
        item VARCHAR(160) NOT NULL DEFAULT 'Paket',
        status VARCHAR(160) NOT NULL DEFAULT 'Menunggu',
        last_desc VARCHAR(500) NOT NULL DEFAULT '',
        last_date VARCHAR(40) NOT NULL DEFAULT '',
        owner_name VARCHAR(160) NOT NULL DEFAULT '',
        owner_phone VARCHAR(32) NOT NULL DEFAULT '',
        notify_owner TINYINT(1) NOT NULL DEFAULT 0,
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        UNIQUE KEY uniq_assistant_packages_resi (user_id, resi)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}
