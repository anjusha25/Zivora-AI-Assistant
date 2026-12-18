/**
 * Django-compatible password hashing & validation using built-in `node:crypto`.
 *
 * Supports:
 * - Verifying existing Django `pbkdf2_sha256$<iterations>$<salt>$<base64>` and
 *   `pbkdf2_sha1$<iterations>$<salt>$<base64>` password hashes natively so
 *   existing ZIVORA users can sign in without resetting their passwords.
 * - Hashing newly registered passwords in Django 5.2's standard `pbkdf2_sha256`
 *   format (600,000+ iterations, 22-char alphanumeric salt, 32-byte SHA-256 key)
 *   so records remain 100% interoperable with Django.
 */

import crypto from 'node:crypto';
import { promisify } from 'node:util';

const pbkdf2Async = promisify(crypto.pbkdf2);

// Matches Django 5.2 PBKDF2PasswordHasher algorithm & salt alphabet.
const DEFAULT_ALGORITHM = 'pbkdf2_sha256';
const DEFAULT_ITERATIONS = 600_000;
const KEY_LENGTH = 32;
const SALT_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const SUPPORTED_DIGESTS = {
  pbkdf2_sha256: { digest: 'sha256', keyLength: 32 },
  pbkdf2_sha1: { digest: 'sha1', keyLength: 20 },
};

const COMMON_PASSWORDS = new Set([
  'password',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'password1',
  'password123',
  'admin123',
  'letmein123',
  'welcome1',
  'iloveyou',
  'abc12345',
]);

function generateSalt(length = 22) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SALT_ALPHABET[bytes[i] % SALT_ALPHABET.length];
  }
  return out;
}

export async function hashPassword(plainPassword, { iterations = DEFAULT_ITERATIONS } = {}) {
  const salt = generateSalt(22);
  const derived = await pbkdf2Async(
    plainPassword,
    salt,
    iterations,
    KEY_LENGTH,
    'sha256'
  );
  return `${DEFAULT_ALGORITHM}$${iterations}$${salt}$${derived.toString('base64')}`;
}

export async function verifyPassword(plainPassword, encodedHash) {
  if (typeof plainPassword !== 'string' || typeof encodedHash !== 'string') {
    return false;
  }

  // Unusable Django passwords start with '!'
  if (!encodedHash || encodedHash.startsWith('!')) {
    return false;
  }

  const parts = encodedHash.split('$');
  if (parts.length !== 4) {
    return false;
  }

  const [algorithm, iterStr, salt, expectedB64] = parts;
  const spec = SUPPORTED_DIGESTS[algorithm];
  if (!spec) {
    return false;
  }

  const iterations = Number.parseInt(iterStr, 10);
  if (!Number.isInteger(iterations) || iterations < 1) {
    return false;
  }

  let expectedBuf;
  try {
    expectedBuf = Buffer.from(expectedB64, 'base64');
  } catch {
    return false;
  }

  if (expectedBuf.length !== spec.keyLength) {
    return false;
  }

  const derived = await pbkdf2Async(
    plainPassword,
    salt,
    iterations,
    spec.keyLength,
    spec.digest
  );

  if (derived.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(derived, expectedBuf);
}

/**
 * Mirrors Django's four built-in AUTH_PASSWORD_VALIDATORS:
 * MinimumLengthValidator, CommonPasswordValidator, NumericPasswordValidator,
 * and UserAttributeSimilarityValidator.
 */
export function validatePasswordStrength(
  password,
  { username = '', email = '', firstName = '', lastName = '' } = {}
) {
  const errors = [];

  if (typeof password !== 'string' || password.length < 8) {
    errors.push('This password is too short. It must contain at least 8 characters.');
  }

  if (typeof password === 'string') {
    if (/^\d+$/.test(password)) {
      errors.push('This password is entirely numeric.');
    }

    const lowered = password.toLowerCase();
    if (COMMON_PASSWORDS.has(lowered)) {
      errors.push('This password is too common.');
    }

    const userAttrs = [username, email.split('@')[0] || '', firstName, lastName]
      .map((v) => (v || '').trim().toLowerCase())
      .filter((v) => v.length >= 3);

    for (const attr of userAttrs) {
      if (lowered.includes(attr)) {
        errors.push('The password is too similar to your personal information.');
        break;
      }
    }
  }

  return errors;
}
