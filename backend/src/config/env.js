/**
 * Environment-driven runtime configuration for the ZIVORA Node.js backend.
 *
 * Loads `backend/.env` if present (never commits secrets). Fails fast if
 * neither JWT_SECRET nor DJANGO_SECRET_KEY is configured.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

const localEnvPath = path.join(BACKEND_ROOT, '.env');
if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
}

function getIntEnv(name, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (Number.isNaN(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} environment variable must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

function getFloatEnv(name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseFloat(raw.trim());
  if (Number.isNaN(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} environment variable must be a number between ${min} and ${max}.`);
  }
  return parsed;
}

function getListEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw || !raw.trim()) {
    return [...fallback];
  }
  const items = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return items.length > 0 ? items : [...fallback];
}

export function parseRateLimit(spec, fallbackMax = 60, fallbackWindowMs = 60_000) {
  if (!spec || typeof spec !== 'string') {
    return { max: fallbackMax, windowMs: fallbackWindowMs };
  }
  const match = spec.trim().match(/^(\d+)\s*\/\s*(second|sec|s|minute|min|m|hour|hr|h|day|d)$/i);
  if (!match) {
    return { max: fallbackMax, windowMs: fallbackWindowMs };
  }
  const max = Math.max(1, Number.parseInt(match[1], 10));
  const unit = match[2].toLowerCase();
  const unitMs = {
    s: 1000,
    sec: 1000,
    second: 1000,
    m: 60_000,
    min: 60_000,
    minute: 60_000,
    h: 3_600_000,
    hr: 3_600_000,
    hour: 3_600_000,
    d: 86_400_000,
    day: 86_400_000,
  }[unit];
  return { max, windowMs: unitMs || fallbackWindowMs };
}

export function loadConfig() {
  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
  const isProduction = nodeEnv === 'production';

  const jwtSecret = (process.env.JWT_SECRET || process.env.DJANGO_SECRET_KEY || '').trim();
  if (!jwtSecret || jwtSecret.startsWith('replace-with-')) {
    throw new Error(
      'JWT_SECRET (or DJANGO_SECRET_KEY) environment variable is required. ' +
        'Configure it in backend/.env or your runtime environment.'
    );
  }

  return {
    nodeEnv,
    isProduction,
    port: getIntEnv('PORT', 8000, { min: 1, max: 65535 }),
    host: (process.env.HOST || '127.0.0.1').trim() || '127.0.0.1',
    timeZone: (process.env.TIME_ZONE || 'Asia/Kolkata').trim() || 'Asia/Kolkata',
    jwt: {
      secret: jwtSecret,
      accessLifetimeMinutes: getIntEnv('JWT_ACCESS_TOKEN_LIFETIME_MINUTES', 30, { min: 1 }),
      refreshLifetimeDays: getIntEnv('JWT_REFRESH_TOKEN_LIFETIME_DAYS', 7, { min: 1 }),
    },
    database: {
      name: (process.env.DATABASE_NAME || '').trim(),
      user: (process.env.DATABASE_USER || '').trim(),
      password: process.env.DATABASE_PASSWORD || '',
      host: (process.env.DATABASE_HOST || 'localhost').trim() || 'localhost',
      port: getIntEnv('DATABASE_PORT', 3306, { min: 1, max: 65535 }),
      connectionLimit: getIntEnv('DATABASE_CONNECTION_LIMIT', 10, { min: 1, max: 100 }),
    },
    ai: {
      provider: (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase() || 'gemini',
      geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
      geminiModel: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim() || 'gemini-3.5-flash-lite',
      timeoutSeconds: getFloatEnv('GEMINI_TIMEOUT_SECONDS', 30, { min: 0.1 }),
      maxRetries: getIntEnv('GEMINI_MAX_RETRIES', 2, { min: 0, max: 5 }),
      retryBackoffSeconds: getFloatEnv('GEMINI_RETRY_BACKOFF_SECONDS', 1.0, { min: 0 }),
    },
    cors: {
      allowedOrigins: getListEnv('CORS_ALLOWED_ORIGINS', [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
      ]),
    },
    throttles: {
      anon: parseRateLimit(process.env.API_THROTTLE_ANON || '30/minute', 30, 60_000),
      user: parseRateLimit(process.env.API_THROTTLE_USER || '120/minute', 120, 60_000),
      auth: parseRateLimit(process.env.API_THROTTLE_AUTH || '10/minute', 10, 60_000),
      aiChat: parseRateLimit(process.env.API_THROTTLE_AI_CHAT || '20/minute', 20, 60_000),
    },
  };
}
