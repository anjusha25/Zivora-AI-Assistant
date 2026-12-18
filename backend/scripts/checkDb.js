/**
 * CLI database connectivity & configuration check (Node.js equivalent of `manage.py check_db`).
 */

import { checkDatabaseDiagnostics, createDatabasePool } from '../src/config/database.js';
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
    const info = await checkDatabaseDiagnostics(pool);
    console.log(
      `MySQL connection OK | version=${info.version} | database=${info.db_name} | charset=${info.charset} | timezone=${config.timeZone}`
    );
    console.log(`sql_mode=${info.sql_mode}`);
  } catch (err) {
    console.error(
      `ERROR: Unable to connect to MySQL at ${config.database.host}:${config.database.port} for database '${config.database.name}': ${err.message}`
    );
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
