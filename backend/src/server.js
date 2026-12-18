/**
 * ZIVORA Node.js REST API server entrypoint.
 *
 * Defaults to http://127.0.0.1:8000 so the unchanged React + Vite frontend
 * (`/api` proxy in frontend/vite.config.js) connects seamlessly.
 */

import { loadConfig } from './config/env.js';
import { createApp } from './app.js';

const config = loadConfig();
const { app, pool } = createApp({ config });

const server = app.listen(config.port, config.host, () => {
  console.log(
    `[zivora-node] Server listening on http://${config.host}:${config.port} (env=${config.nodeEnv}, tz=${config.timeZone})`
  );
});

async function shutdown(signal) {
  console.log(`[zivora-node] Received ${signal}; closing server and MySQL pool...`);
  server.close(async () => {
    try {
      await pool.end();
    } finally {
      process.exit(0);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
