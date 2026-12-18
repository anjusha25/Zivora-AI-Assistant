/**
 * ZIVORA Node.js REST API server entrypoint.
 *
 * Defaults to http://127.0.0.1:8000 so the unchanged React + Vite frontend
 * (`/api` proxy in frontend/vite.config.js) connects seamlessly.
 */

import { ensureIndexes } from './config/database.js';
import { loadConfig } from './config/env.js';
import { createApp } from './app.js';

const config = loadConfig();
const { app, database } = createApp({ config });

// Attempt eager MongoDB connection & idempotent index setup on boot; if MongoDB
// is temporarily unavailable, the server still starts and /api/health/ reports 503.
database
  .connect()
  .then((db) => ensureIndexes(db))
  .then(() => {
    console.log(
      `[zivora-node] Connected to MongoDB database '${database.dbName}' (${database.redactedUri}) and verified indexes.`
    );
  })
  .catch((err) => {
    console.warn(
      `[zivora-node] MongoDB unavailable at startup (${database.redactedUri}): ${err.message}`
    );
  });

const server = app.listen(config.port, config.host, () => {
  console.log(
    `[zivora-node] Server listening on http://${config.host}:${config.port} (env=${config.nodeEnv}, tz=${config.timeZone})`
  );
});

async function shutdown(signal) {
  console.log(`[zivora-node] Received ${signal}; closing server and MongoDB client...`);
  server.close(async () => {
    try {
      await database.close();
    } finally {
      process.exit(0);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
