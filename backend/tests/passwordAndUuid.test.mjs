import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';

import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from '../src/utils/password.js';
import { generateUuid, isValidUuid, normalizeUuid, toApiUuid } from '../src/utils/uuid.js';

describe('PBKDF2 Password Hashing Compatibility & UUID Utilities', () => {
  it('verifies legacy pbkdf2_sha256 hashes without requiring password resets', async () => {
    const plain = 'ZivoraTestPass#2026!';
    const salt = 'LegacySalt123456789012';
    const iterations = 100_000;
    const derived = crypto.pbkdf2Sync(plain, salt, iterations, 32, 'sha256').toString('base64');
    const encoded = `pbkdf2_sha256$${iterations}$${salt}$${derived}`;

    assert.equal(await verifyPassword(plain, encoded), true);
    assert.equal(await verifyPassword('WrongPassword#2026!', encoded), false);
    assert.equal(await verifyPassword(plain, '!unusablepasswordhash'), false);
    assert.equal(await verifyPassword(plain, 'malformed-hash'), false);
  });

  it('hashes new passwords in pbkdf2_sha256 format', async () => {
    const encoded = await hashPassword('StrongPass#99!', { iterations: 10_000 });
    assert.match(encoded, /^pbkdf2_sha256\$10000\$[A-Za-z0-9]{22}\$[A-Za-z0-9+/=]+$/);
    assert.equal(await verifyPassword('StrongPass#99!', encoded), true);
    assert.equal(await verifyPassword('OtherPass#99!', encoded), false);
  });

  it('enforces password strength rules', () => {
    assert.ok(validatePasswordStrength('short').length > 0);
    assert.ok(validatePasswordStrength('123456789').length > 0);
    assert.ok(validatePasswordStrength('password123').length > 0);
    assert.ok(
      validatePasswordStrength('alice_super_secret', { username: 'alice' }).length > 0
    );
    assert.deepEqual(
      validatePasswordStrength('UniqueStrong#2026!', {
        username: 'alice',
        email: 'alice@zivora.local',
      }),
      []
    );
  });

  it('normalizes both hyphenated and legacy 32-char hex UUIDs into canonical RFC 4122 format', () => {
    const apiUuid = generateUuid();
    assert.equal(isValidUuid(apiUuid), true);

    const compact = apiUuid.replace(/-/g, '').toUpperCase();
    assert.equal(isValidUuid(compact), true);
    assert.equal(normalizeUuid(compact), apiUuid.toLowerCase());
    assert.equal(toApiUuid(compact), apiUuid.toLowerCase());
    assert.equal(normalizeUuid('not-a-uuid'), null);
  });
});
