/**
 * Scoped rate limiters matching ZIVORA's DRF throttle scopes:
 * - anon (30/min)
 * - user (120/min)
 * - auth (10/min)
 * - ai_chat (20/min)
 */

import rateLimit from 'express-rate-limit';

function buildLimiter({ max, windowMs, keyGenerator }) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator,
    handler(req, res) {
      const resetTime = req.rateLimit?.resetTime;
      const retryAfter = resetTime
        ? Math.max(1, Math.ceil((new Date(resetTime).getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);

      res.status(429).json({
        error: 'Too many requests. Please try again shortly.',
        code: 'rate_limit_exceeded',
        retry_after: retryAfter,
      });
    },
  });
}

export function createRateLimiters(throttleConfig) {
  const ipKey = (req) => req.ip || req.socket?.remoteAddress || 'unknown';
  const userOrIpKey = (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${ipKey(req)}`);

  return {
    anon: buildLimiter({ ...throttleConfig.anon, keyGenerator: ipKey }),
    user: buildLimiter({ ...throttleConfig.user, keyGenerator: userOrIpKey }),
    auth: buildLimiter({ ...throttleConfig.auth, keyGenerator: ipKey }),
    aiChat: buildLimiter({ ...throttleConfig.aiChat, keyGenerator: userOrIpKey }),
  };
}
