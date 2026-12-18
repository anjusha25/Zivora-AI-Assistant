/**
 * MongoDB connection manager, collection names, index initialization, and health checks.
 *
 * Enforces:
 * - MongoDB exclusively (no SQLite, PostgreSQL, or MySQL fallback)
 * - Credentials loaded solely from environment variables (never hardcoded or logged)
 * - Idempotent index creation for uniqueness, ownership queries, chronological ordering, and token TTL
 */

import { MongoClient } from 'mongodb';

export const COLLECTIONS = Object.freeze({
  counters: 'counters',
  users: 'users',
  outstandingTokens: 'outstanding_tokens',
  blacklistedTokens: 'blacklisted_tokens',
  conversations: 'conversations',
  messages: 'messages',
});

/**
 * Redact embedded credentials in a MongoDB URI before logging or reporting errors.
 */
export function redactMongoUri(uri) {
  if (!uri || typeof uri !== 'string') {
    return '<unconfigured>';
  }
  return uri.replace(/(mongodb(?:\+srv)?:\/\/)([^:@/\s]+)(?::([^@/\s]*))?@/i, '$1***:***@');
}

/**
 * Create a lazy-connecting, single-flight MongoDB database handle.
 */
export function createMongoDatabase(dbConfig) {
  const uri = (dbConfig?.uri || '').trim();
  const dbName = (dbConfig?.dbName || 'zivora_db').trim() || 'zivora_db';

  let client = null;
  let connectPromise = null;

  async function connect() {
    if (!uri || uri.includes('replace-with-')) {
      throw new Error(
        'MONGODB_URI is not configured. Set a valid MongoDB connection URI in backend/.env.'
      );
    }

    if (!connectPromise) {
      const nextClient = new MongoClient(uri, {
        maxPoolSize: dbConfig?.maxPoolSize || 10,
        serverSelectionTimeoutMS: dbConfig?.serverSelectionTimeoutMs || 5000,
        connectTimeoutMS: dbConfig?.serverSelectionTimeoutMs || 5000,
      });

      connectPromise = nextClient
        .connect()
        .then(() => {
          client = nextClient;
          return client.db(dbName);
        })
        .catch(async (err) => {
          connectPromise = null;
          client = null;
          try {
            await nextClient.close();
          } catch {
            // ignore close error on failed initial connect
          }
          throw err;
        });
    }

    return connectPromise;
  }

  async function getDb() {
    return connect();
  }

  async function getCollection(name) {
    const db = await getDb();
    return db.collection(name);
  }

  async function close() {
    const activeClient = client;
    client = null;
    connectPromise = null;
    if (activeClient) {
      await activeClient.close();
    }
  }

  return {
    dbName,
    redactedUri: redactMongoUri(uri),
    connect,
    getDb,
    getCollection,
    close,
  };
}

/**
 * Ensure all required MongoDB indexes exist idempotently without modifying existing data.
 */
export async function ensureIndexes(db) {
  await Promise.all([
    db.collection(COLLECTIONS.users).createIndexes([
      { key: { id: 1 }, name: 'users_id_uniq', unique: true },
      { key: { username: 1 }, name: 'users_username_uniq', unique: true },
      { key: { email_lower: 1 }, name: 'users_email_lower_uniq', unique: true },
    ]),
    db.collection(COLLECTIONS.outstandingTokens).createIndexes([
      { key: { jti: 1 }, name: 'outstanding_tokens_jti_uniq', unique: true },
      { key: { user_id: 1 }, name: 'outstanding_tokens_user_idx' },
      {
        key: { expires_at: 1 },
        name: 'outstanding_tokens_expires_ttl',
        expireAfterSeconds: 0,
      },
    ]),
    db.collection(COLLECTIONS.blacklistedTokens).createIndexes([
      { key: { jti: 1 }, name: 'blacklisted_tokens_jti_uniq', unique: true },
      {
        key: { expires_at: 1 },
        name: 'blacklisted_tokens_expires_ttl',
        expireAfterSeconds: 0,
      },
    ]),
    db.collection(COLLECTIONS.conversations).createIndexes([
      {
        key: { user_id: 1, updated_at: -1, created_at: -1 },
        name: 'conv_user_updated_idx',
      },
      { key: { user_id: 1, created_at: -1 }, name: 'conv_user_created_idx' },
    ]),
    db.collection(COLLECTIONS.messages).createIndexes([
      {
        key: { conversation_id: 1, created_at: 1, sequence: 1, id: 1 },
        name: 'msg_conv_chronological_idx',
      },
      {
        key: { conversation_id: 1, sequence: 1 },
        name: 'msg_conv_seq_uniq',
        unique: true,
      },
    ]),
  ]);
}

export async function checkDatabaseHealth(database) {
  const db = await database.getDb();
  await db.command({ ping: 1 });

  let version = null;
  try {
    const buildInfo = await db.admin().command({ buildInfo: 1 });
    version = buildInfo?.version || null;
  } catch {
    // Some restricted MongoDB Atlas roles disallow buildInfo; ping already confirmed health.
  }

  return {
    connected: true,
    engine: 'mongodb',
    version,
  };
}

export async function checkDatabaseDiagnostics(database) {
  const db = await database.getDb();
  const health = await checkDatabaseHealth(database);
  const collectionInfos = await db.listCollections({}, { nameOnly: true }).toArray();

  return {
    engine: 'mongodb',
    version: health.version || 'unknown',
    db_name: db.databaseName,
    collections: collectionInfos.map((c) => c.name).sort(),
  };
}
