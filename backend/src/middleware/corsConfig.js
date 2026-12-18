/**
 * Explicit CORS allowlist matching Django's django-cors-headers configuration.
 * Credentials are disabled because authentication uses Authorization Bearer headers.
 */

import cors from 'cors';

export function createCorsMiddleware(allowedOrigins) {
  const allowSet = new Set(allowedOrigins || []);

  return cors({
    origin(origin, callback) {
      // Allow same-origin / non-browser requests (no Origin header)
      if (!origin) {
        callback(null, false);
        return;
      }
      if (allowSet.has(origin)) {
        callback(null, true);
        return;
      }
      // Omit Access-Control-Allow-Origin for disallowed origins (matches django-cors-headers)
      callback(null, false);
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept'],
  });
}
