/**
 * Idempotent MySQL 8.0 schema initialization script preserving existing Django
 * tables and user/conversation/message data.
 */

import { createDatabasePool, ensureCompatibleSchema } from '../src/config/database.js';
import { loadConfig } from '../src/config/env.js';

async function main() {
  const config = loadConfig();
  if (!config.database.name || !config.database.user) {
    console.error(
      'ERROR: DATABASE_NAME and DATABASE_USER must be configured in backend/.env.'
    );
    process.exit(1);
  }

  const pool = createDatabasePool(config.database);
  try {
    await ensureCompatibleSchema(pool);
    console.log(
      `Schema verified/initialized successfully on MySQL database '${config.database.name}'.`
    );
  } catch (err) {
    console.error(`ERROR: Failed to initialize schema: ${err.message}`);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
