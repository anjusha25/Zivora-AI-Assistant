/**
 * MySQL 8.0 Community Edition connection pool and Django-compatible schema setup.
 *
 * Enforces:
 * - MySQL exclusively (no SQLite or PostgreSQL fallback)
 * - utf8mb4 charset
 * - STRICT_TRANS_TABLES SQL mode on every session
 * - UTC storage timezone matching Django's USE_TZ = True
 */

import mysql from 'mysql2/promise';

export function createDatabasePool(dbConfig) {
  const pool = mysql.createPool({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.name,
    charset: 'utf8mb4',
    timezone: 'Z',
    waitForConnections: true,
    connectionLimit: dbConfig.connectionLimit || 10,
    queueLimit: 0,
    namedPlaceholders: false,
  });

  // Enforce STRICT_TRANS_TABLES on every newly established pooled connection.
  pool.pool.on('connection', (rawConnection) => {
    rawConnection.query("SET sql_mode='STRICT_TRANS_TABLES'");
  });

  return pool;
}

export async function checkDatabaseHealth(pool) {
  const [rows] = await pool.query('SELECT 1 AS ok, VERSION() AS version');
  return {
    connected: true,
    engine: 'mysql',
    version: rows[0]?.version || null,
  };
}

export async function checkDatabaseDiagnostics(pool) {
  const [rows] = await pool.query(
    'SELECT VERSION() AS version, DATABASE() AS db_name, @@character_set_database AS charset, @@sql_mode AS sql_mode'
  );
  return rows[0];
}

/**
 * Ensure Django-compatible MySQL 8.0 tables exist without dropping or mutating
 * any existing user, conversation, message, or token-blacklist records.
 */
export async function ensureCompatibleSchema(pool) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS auth_user (
      id INT NOT NULL AUTO_INCREMENT,
      password VARCHAR(128) NOT NULL,
      last_login DATETIME(6) NULL,
      is_superuser TINYINT(1) NOT NULL DEFAULT 0,
      username VARCHAR(150) NOT NULL,
      first_name VARCHAR(150) NOT NULL DEFAULT '',
      last_name VARCHAR(150) NOT NULL DEFAULT '',
      email VARCHAR(254) NOT NULL DEFAULT '',
      is_staff TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      date_joined DATETIME(6) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY auth_user_username_uniq (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS token_blacklist_outstandingtoken (
      id BIGINT NOT NULL AUTO_INCREMENT,
      token LONGTEXT NOT NULL,
      created_at DATETIME(6) NULL,
      expires_at DATETIME(6) NOT NULL,
      user_id INT NULL,
      jti VARCHAR(255) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY token_blacklist_outstandingtoken_jti_uniq (jti),
      KEY token_blacklist_outstandingtoken_user_idx (user_id),
      CONSTRAINT token_blacklist_outstandingtoken_user_fk
        FOREIGN KEY (user_id) REFERENCES auth_user (id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS token_blacklist_blacklistedtoken (
      id BIGINT NOT NULL AUTO_INCREMENT,
      blacklisted_at DATETIME(6) NOT NULL,
      token_id BIGINT NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY token_blacklist_blacklistedtoken_token_uniq (token_id),
      CONSTRAINT token_blacklist_blacklistedtoken_token_fk
        FOREIGN KEY (token_id) REFERENCES token_blacklist_outstandingtoken (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS conversations_conversation (
      id CHAR(32) NOT NULL,
      title VARCHAR(255) NOT NULL DEFAULT 'New Conversation',
      created_at DATETIME(6) NOT NULL,
      updated_at DATETIME(6) NOT NULL,
      user_id INT NOT NULL,
      PRIMARY KEY (id),
      KEY conv_user_updated_idx (user_id, updated_at DESC),
      KEY conv_user_created_idx (user_id, created_at DESC),
      CONSTRAINT conv_user_fk
        FOREIGN KEY (user_id) REFERENCES auth_user (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS conversations_message (
      id CHAR(32) NOT NULL,
      role VARCHAR(16) NOT NULL,
      content LONGTEXT NOT NULL,
      provider VARCHAR(32) NOT NULL DEFAULT '',
      model_name VARCHAR(100) NOT NULL DEFAULT '',
      created_at DATETIME(6) NOT NULL,
      conversation_id CHAR(32) NOT NULL,
      sequence INT UNSIGNED NOT NULL DEFAULT 0,
      PRIMARY KEY (id),
      KEY msg_conv_created_idx (conversation_id, created_at),
      KEY msg_conv_created_seq_idx (conversation_id, created_at, sequence),
      KEY msg_conv_seq_idx (conversation_id, sequence),
      CONSTRAINT msg_conv_fk
        FOREIGN KEY (conversation_id) REFERENCES conversations_conversation (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];

  for (const sql of statements) {
    await pool.query(sql);
  }

  // Upgrade existing Django 0001 tables safely if `sequence` column was not yet migrated.
  const [cols] = await pool.query(
    `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'conversations_message'
        AND COLUMN_NAME = 'sequence'`
  );
  if (cols.length === 0) {
    await pool.query(
      'ALTER TABLE conversations_message ADD COLUMN sequence INT UNSIGNED NOT NULL DEFAULT 0'
    );
    await pool.query(
      'CREATE INDEX msg_conv_created_seq_idx ON conversations_message (conversation_id, created_at, sequence)'
    );
    await pool.query(
      'CREATE INDEX msg_conv_seq_idx ON conversations_message (conversation_id, sequence)'
    );
  }
}
