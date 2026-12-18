/**
 * Idempotent MongoDB database & index initialization script (`npm run db:init`).
 * Safe to run repeatedly; never deletes or overwrites existing documents.
 */

import {
  createMongoDatabase,
  ensureIndexes,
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
    const db = await database.connect();
    await ensureIndexes(db);
    console.log(
      `MongoDB indexes verified/initialized successfully on database '${db.databaseName}' (${database.redactedUri}).`
    );
  } catch (err) {
    console.error(
      `ERROR: Failed to initialize MongoDB indexes (${database.redactedUri}): ${err.message}`
    );
    process.exit(1);
  } finally {
    await database.close();
  }
}

main();
