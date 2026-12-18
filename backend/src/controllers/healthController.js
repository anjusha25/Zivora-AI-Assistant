/**
 * Health check controller validating live MySQL connectivity and timezone.
 */

export function createHealthController({ checkHealth, timeZone }) {
  return {
    async getHealth(_req, res) {
      try {
        const db = await checkHealth();
        res.status(200).json({
          status: 'ok',
          database: {
            status: 'connected',
            engine: db.engine || 'mysql',
            version: db.version || null,
          },
          timezone: timeZone,
        });
      } catch {
        res.status(503).json({
          status: 'error',
          database: {
            status: 'unavailable',
            engine: 'mysql',
          },
          timezone: timeZone,
        });
      }
    },
  };
}
