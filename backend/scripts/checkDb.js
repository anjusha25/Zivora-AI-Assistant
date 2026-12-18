/**
 * CLI MongoDB connectivity & diagnostics check (`npm run check:db`).
 * Never logs credentials from MONGODB_URI.
 */

import {
  checkDatabaseDiagnostics,
  createMongoDatabase,
} from '../src/config/database.js';
import { loadConfig } from '../src/config/env.js';

async function main() {
  const config = loadConfig();
  if (!config.database.uri || config.database.uri.includes('replace-with-')) {
    console.error(
      'ERROR: MONGODB_URI must be configured in backend/.env (or your environment).'
    );
    process.exit(1);
  }

  const database = createMongoDatabase(config.database);
  try {
    const info = await checkDatabaseDiagnostics(database);
    console.log(
      `MongoDB connection OK | version=${info.version} | database=${info.db_name} | collections=${info.collections.length} | timezone=${config.timeZone}`
    );
    if (info.collections.length > 0) {
      console.log(`collections=${info.collections.join(', ')}`);
    }
  } catch (err) {
    console.error(
      `ERROR: Unable to connect to MongoDB (${database.redactedUri}) for database '${config.database.dbName}': ${err.message}`
    );
    process.exit(1);
  } finally {
    await database.close();
  }
}

main();
