import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  COLLECTIONS,
  checkDatabaseHealth,
  ensureIndexes,
  redactMongoUri,
} from '../src/config/database.js';
import {
  importDataToMongo,
  transformMysqlExport,
} from '../scripts/migrateMysqlToMongo.js';
import { createInMemoryMongoDatabase } from './mockMongoDatabase.mjs';

describe('MongoDB Database Utilities & Rerunnable Migration Tool', () => {
  it('redacts embedded credentials in MongoDB URIs safely', () => {
    assert.equal(
      redactMongoUri('mongodb+srv://zivora_user:SuperSecretPass@cluster0.example.mongodb.net/zivora_db'),
      'mongodb+srv://***:***@cluster0.example.mongodb.net/zivora_db'
    );
    assert.equal(
      redactMongoUri('mongodb://admin:p4ss@127.0.0.1:27017/zivora_db'),
      'mongodb://***:***@127.0.0.1:27017/zivora_db'
    );
    assert.equal(redactMongoUri('mongodb://127.0.0.1:27017'), 'mongodb://127.0.0.1:27017');
    assert.equal(redactMongoUri(''), '<unconfigured>');
  });

  it('creates all required unique, composite, and TTL indexes idempotently', async () => {
    const mockDb = createInMemoryMongoDatabase();
    const db = await mockDb.getDb();
    await ensureIndexes(db);

    const userIndexes = db.collection(COLLECTIONS.users)._indexes.map((i) => i.name);
    assert.ok(userIndexes.includes('users_id_uniq'));
    assert.ok(userIndexes.includes('users_username_uniq'));
    assert.ok(userIndexes.includes('users_email_lower_uniq'));

    const msgIndexes = db.collection(COLLECTIONS.messages)._indexes.map((i) => i.name);
    assert.ok(msgIndexes.includes('msg_conv_chronological_idx'));
    assert.ok(msgIndexes.includes('msg_conv_seq_uniq'));

    const blIndexes = db.collection(COLLECTIONS.blacklistedTokens)._indexes;
    assert.ok(blIndexes.some((i) => i.name === 'blacklisted_tokens_jti_uniq' && i.unique));
    assert.ok(
      blIndexes.some(
        (i) => i.name === 'blacklisted_tokens_expires_ttl' && i.expireAfterSeconds === 0
      )
    );
  });

  it('reports healthy MongoDB ping even when restricted roles disallow buildInfo', async () => {
    const restrictedDb = createInMemoryMongoDatabase({ failBuildInfo: true });
    const health = await checkDatabaseHealth(restrictedDb);
    assert.deepEqual(health, {
      connected: true,
      engine: 'mongodb',
      version: null,
    });
  });

  it('transforms and idempotently imports legacy MySQL records without duplicates', async () => {
    const compactConvId = '77083e515cea40e08c97b76cfab68be7';
    const compactMsg1 = '11111111111141118111111111111111';
    const compactMsg2 = '22222222222242228222222222222222';

    const legacyExport = {
      users: [
        {
          id: 7,
          username: 'legacy_alice',
          email: 'Legacy@Example.com',
          first_name: 'Alice',
          last_name: 'Migrated',
          password: 'pbkdf2_sha256$1000000$salt$hash',
          is_active: 1,
          is_staff: 0,
          is_superuser: 0,
          date_joined: '2026-01-10 10:00:00.000000',
          last_login: null,
        },
      ],
      conversations: [
        {
          id: compactConvId,
          user_id: 7,
          title: 'Migrated Chat',
          created_at: '2026-01-10 10:05:00.000000',
          updated_at: '2026-01-10 10:06:00.000000',
        },
      ],
      messages: [
        {
          id: compactMsg1,
          conversation_id: compactConvId,
          sequence: 1,
          role: 'user',
          content: 'Hello from MySQL',
          provider: '',
          model_name: '',
          created_at: '2026-01-10 10:05:01.000000',
        },
        {
          id: compactMsg2,
          conversation_id: compactConvId,
          sequence: 2,
          role: 'assistant',
          content: 'Hello from Gemini',
          provider: 'gemini',
          model_name: 'gemini-3.5-flash-lite',
          created_at: '2026-01-10 10:05:02.000000',
        },
      ],
      outstanding_tokens: [
        {
          id: 101,
          jti: 'jti-abc-123',
          user_id: 7,
          token: 'eyJhbGciOiJIUzI1NiJ9.mock.sig',
          created_at: '2026-01-10 10:00:00.000000',
          expires_at: '2026-01-17 10:00:00.000000',
        },
      ],
      blacklisted_tokens: [
        {
          id: 50,
          token_id: 101,
          blacklisted_at: '2026-01-10 11:00:00.000000',
        },
      ],
    };

    const transformed = transformMysqlExport(legacyExport);
    assert.equal(transformed.conversations[0].id, '77083e51-5cea-40e0-8c97-b76cfab68be7');
    assert.equal(transformed.conversations[0].message_seq, 2);
    assert.equal(transformed.messages[0].id, '11111111-1111-4111-8111-111111111111');
    assert.equal(transformed.blacklistedTokens[0].jti, 'jti-abc-123');

    const mockDb = createInMemoryMongoDatabase();

    // Dry-run performs zero writes
    const drySummary = await importDataToMongo(mockDb, transformed, { dryRun: true });
    assert.equal(drySummary.dryRun, true);
    assert.equal(drySummary.users, 1);
    assert.equal(mockDb._collections.get(COLLECTIONS.users)._docs.length, 0);

    // Run import twice to verify idempotency
    await importDataToMongo(mockDb, transformed, { dryRun: false });
    await importDataToMongo(mockDb, transformed, { dryRun: false });

    assert.equal(mockDb._collections.get(COLLECTIONS.users)._docs.length, 1);
    assert.equal(mockDb._collections.get(COLLECTIONS.conversations)._docs.length, 1);
    assert.equal(mockDb._collections.get(COLLECTIONS.messages)._docs.length, 2);
    assert.equal(mockDb._collections.get(COLLECTIONS.blacklistedTokens)._docs.length, 1);

    const counter = await (await mockDb.getCollection(COLLECTIONS.counters)).findOne({
      _id: 'users',
    });
    assert.equal(counter.seq, 7);
  });
});
