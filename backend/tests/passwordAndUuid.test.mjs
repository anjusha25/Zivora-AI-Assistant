import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';

import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from '../src/utils/password.js';
import { generateUuid, isValidUuid, toApiUuid, toDbUuid } from '../src/utils/uuid.js';

describe('Django Password Hashing Compatibility & UUID Utilities', () => {
  it('verifies native Django pbkdf2_sha256 hashes without requiring password resets', async () => {
    // Reproduce exact Django PBKDF2PasswordHasher vector (pbkdf2_sha256$iterations$salt$b64)
    const plain = 'ZivoraTestPass#2026!';
    const salt = 'DjangoSalt123456789012';
    const iterations = 100_000;
    const derived = crypto.pbkdf2Sync(plain, salt, iterations, 32, 'sha256').toString('base64');
    const djangoEncoded = `pbkdf2_sha256$${iterations}$${salt}$${derived}`;

    assert.equal(await verifyPassword(plain, djangoEncoded), true);
    assert.equal(await verifyPassword('WrongPassword#2026!', djangoEncoded), false);
    assert.equal(await verifyPassword(plain, '!unusablepasswordhash'), false);
    assert.equal(await verifyPassword(plain, 'malformed-hash'), false);
  });

  it('hashes new passwords in Django-compatible pbkdf2_sha256 format', async () => {
    const encoded = await hashPassword('StrongPass#99!', { iterations: 10_000 });
    assert.match(encoded, /^pbkdf2_sha256\$10000\$[A-Za-z0-9]{22}\$[A-Za-z0-9+/=]+$/);
    assert.equal(await verifyPassword('StrongPass#99!', encoded), true);
    assert.equal(await verifyPassword('OtherPass#99!', encoded), false);
  });

  it('enforces Django-compatible password strength rules', () => {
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

  it('converts cleanly between hyphenated API UUIDs and Django MySQL CHAR(32) UUIDs', () => {
    const apiUuid = generateUuid();
    assert.equal(isValidUuid(apiUuid), true);

    const dbUuid = toDbUuid(apiUuid);
    assert.equal(dbUuid.length, 32);
    assert.equal(dbUuid.includes('-'), false);
    assert.equal(toApiUuid(dbUuid), apiUuid.toLowerCase());
    assert.equal(toDbUuid('not-a-uuid'), null);
  });
});
