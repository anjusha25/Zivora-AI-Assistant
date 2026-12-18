/**
 * HISTORICAL MIGRATION TOOL: Safe, non-destructive, rerunnable MySQL -> MongoDB importer.
 *
 * Reads existing ZIVORA data from either:
 *   1. A live legacy MySQL database via read-only SELECT queries using the local `mysql` CLI
 *      (requires zero MySQL npm packages; password passed via MYSQL_PWD env var, never logged), OR
 *   2. A portable JSON export file (`--from-json <path>`).
 *
 * Safety guarantees:
 * - Read-only against MySQL (never deletes, truncates, or mutates source data).
 * - Idempotent upserts into MongoDB keyed by deterministic IDs (`id` / `jti`) so re-running
 *   is safe and never creates duplicates.
 * - Preserves integer user IDs, Django PBKDF2 password hashes, canonical RFC 4122 UUIDs,
 *   chronological message `sequence` values, `message_seq` counters, and blacklisted tokens.
 * - Supports `--dry-run` to preview document counts without writing to MongoDB.
 *
 * Usage:
 *   node scripts/migrateMysqlToMongo.js --from-mysql [--dry-run]
 *   node scripts/migrateMysqlToMongo.js --from-json ./export.json [--dry-run]
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  COLLECTIONS,
  createMongoDatabase,
  ensureIndexes,
} from '../src/config/database.js';
import { loadConfig } from '../src/config/env.js';
import { normalizeUuid } from '../src/utils/uuid.js';

const execFileAsync = promisify(execFile);

function toDateOrNull(value) {
  if (!value || value === 'NULL') {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const str = String(value).trim();
  if (!str) {
    return null;
  }
  // Normalize MySQL DATETIME string "YYYY-MM-DD HH:MM:SS(.ffffff)" as UTC
  const isoCandidate = str.includes('T') ? str : `${str.replace(' ', 'T')}Z`;
  const parsed = new Date(isoCandidate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return String(value).trim() === '1' || String(value).trim().toLowerCase() === 'true';
}

/**
 * Pure transformation converting legacy MySQL table rows into MongoDB documents.
 */
export function transformMysqlExport(rawData = {}) {
  const rawUsers = Array.isArray(rawData.users) ? rawData.users : [];
  const rawConversations = Array.isArray(rawData.conversations) ? rawData.conversations : [];
  const rawMessages = Array.isArray(rawData.messages) ? rawData.messages : [];
  const rawOutstanding = Array.isArray(rawData.outstanding_tokens)
    ? rawData.outstanding_tokens
    : [];
  const rawBlacklisted = Array.isArray(rawData.blacklisted_tokens)
    ? rawData.blacklisted_tokens
    : [];

  const users = rawUsers.map((row) => {
    const id = Number(row.id);
    const email = String(row.email || '').trim().toLowerCase();
    return {
      _id: id,
      id,
      username: String(row.username || '').trim(),
      email,
      email_lower: email,
      first_name: String(row.first_name || '').trim(),
      last_name: String(row.last_name || '').trim(),
      password: String(row.password || ''),
      is_active: toBool(row.is_active ?? 1),
      is_staff: toBool(row.is_staff ?? 0),
      is_superuser: toBool(row.is_superuser ?? 0),
      date_joined: toDateOrNull(row.date_joined) || new Date(),
      last_login: toDateOrNull(row.last_login),
    };
  });

  // Group and normalize messages so missing/zero legacy sequences are deterministically backfilled.
  const messagesByConv = new Map();
  for (const row of rawMessages) {
    const convId = normalizeUuid(String(row.conversation_id || ''));
    const msgId = normalizeUuid(String(row.id || ''));
    if (!convId || !msgId) {
      continue;
    }
    const createdAt = toDateOrNull(row.created_at) || new Date();
    const seqNum = Number(row.sequence || 0);
    const list = messagesByConv.get(convId) || [];
    list.push({
      _id: msgId,
      id: msgId,
      conversation_id: convId,
      sequence: Number.isInteger(seqNum) && seqNum > 0 ? seqNum : 0,
      role: String(row.role || 'user').trim().toLowerCase(),
      content: String(row.content || ''),
      provider: String(row.provider || '').trim(),
      model_name: String(row.model_name || '').trim(),
      created_at: createdAt,
    });
    messagesByConv.set(convId, list);
  }

  const messages = [];
  const maxSeqByConv = new Map();
  for (const [convId, list] of messagesByConv.entries()) {
    list.sort(
      (a, b) =>
        a.created_at.getTime() - b.created_at.getTime() ||
        a.sequence - b.sequence ||
        a.id.localeCompare(b.id)
    );
    let maxSeq = 0;
    const used = new Set();
    for (const msg of list) {
      let seq = msg.sequence;
      if (seq <= 0 || used.has(seq)) {
        seq = maxSeq + 1;
      }
      used.add(seq);
      if (seq > maxSeq) maxSeq = seq;
      msg.sequence = seq;
      messages.push(msg);
    }
    maxSeqByConv.set(convId, maxSeq);
  }

  const conversations = rawConversations
    .map((row) => {
      const id = normalizeUuid(String(row.id || ''));
      if (!id) return null;
      return {
        _id: id,
        id,
        user_id: Number(row.user_id),
        title: String(row.title || 'New Conversation').trim() || 'New Conversation',
        message_seq: maxSeqByConv.get(id) || 0,
        created_at: toDateOrNull(row.created_at) || new Date(),
        updated_at: toDateOrNull(row.updated_at) || new Date(),
      };
    })
    .filter(Boolean);

  const outstandingById = new Map();
  const outstandingTokens = rawOutstanding
    .filter((row) => row.jti)
    .map((row) => {
      const doc = {
        jti: String(row.jti).trim(),
        user_id:
          row.user_id === null || row.user_id === undefined || row.user_id === ''
            ? null
            : Number(row.user_id),
        token: String(row.token || ''),
        created_at: toDateOrNull(row.created_at) || new Date(),
        expires_at: toDateOrNull(row.expires_at) || new Date(),
      };
      if (row.id !== undefined && row.id !== null) {
        outstandingById.set(Number(row.id), doc);
      }
      return doc;
    });

  const blacklistedTokens = rawBlacklisted
    .map((row) => {
      const linked =
        row.jti
          ? {
              jti: String(row.jti).trim(),
              user_id:
                row.user_id === null || row.user_id === undefined || row.user_id === ''
                  ? null
                  : Number(row.user_id),
              expires_at: toDateOrNull(row.expires_at) || new Date(),
            }
          : outstandingById.get(Number(row.token_id));

      if (!linked || !linked.jti) {
        return null;
      }

      return {
        jti: linked.jti,
        user_id: linked.user_id ?? null,
        blacklisted_at: toDateOrNull(row.blacklisted_at) || new Date(),
        expires_at: linked.expires_at || new Date(),
      };
    })
    .filter(Boolean);

  return {
    users,
    conversations,
    messages,
    outstandingTokens,
    blacklistedTokens,
  };
}

/**
 * Idempotently upsert transformed documents into MongoDB without duplicating records
 * or touching any source database.
 */
export async function importDataToMongo(database, transformed, { dryRun = false } = {}) {
  const summary = {
    dryRun,
    users: transformed.users.length,
    conversations: transformed.conversations.length,
    messages: transformed.messages.length,
    outstandingTokens: transformed.outstandingTokens.length,
    blacklistedTokens: transformed.blacklistedTokens.length,
  };

  if (dryRun) {
    return summary;
  }

  const usersCol = await database.getCollection(COLLECTIONS.users);
  for (const doc of transformed.users) {
    await usersCol.updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
  }

  // Advance user ID counter past highest migrated user ID so new signups never collide.
  const maxUserId = transformed.users.reduce((max, u) => Math.max(max, u.id), 0);
  if (maxUserId > 0) {
    const countersCol = await database.getCollection(COLLECTIONS.counters);
    await countersCol.updateOne(
      { _id: 'users' },
      { $max: { seq: maxUserId } },
      { upsert: true }
    );
  }

  const convCol = await database.getCollection(COLLECTIONS.conversations);
  for (const doc of transformed.conversations) {
    const { message_seq, ...rest } = doc;
    await convCol.updateOne(
      { _id: doc._id },
      { $set: rest, $max: { message_seq } },
      { upsert: true }
    );
  }

  const msgCol = await database.getCollection(COLLECTIONS.messages);
  for (const doc of transformed.messages) {
    await msgCol.updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
  }

  const outCol = await database.getCollection(COLLECTIONS.outstandingTokens);
  for (const doc of transformed.outstandingTokens) {
    await outCol.updateOne({ jti: doc.jti }, { $set: doc }, { upsert: true });
  }

  const blCol = await database.getCollection(COLLECTIONS.blacklistedTokens);
  for (const doc of transformed.blacklistedTokens) {
    await blCol.updateOne({ jti: doc.jti }, { $set: doc }, { upsert: true });
  }

  return summary;
}

async function queryMysqlJsonArray(mysqlCfg, sql) {
  const args = [
    '--batch',
    '--raw',
    '--skip-column-names',
    '--default-character-set=utf8mb4',
    '-h',
    mysqlCfg.host,
    '-P',
    String(mysqlCfg.port),
    '-u',
    mysqlCfg.user,
    mysqlCfg.database,
    '-e',
    sql,
  ];
  const { stdout } = await execFileAsync(mysqlCfg.bin, args, {
    env: {
      ...process.env,
      MYSQL_PWD: mysqlCfg.password,
    },
    maxBuffer: 50 * 1024 * 1024,
  });

  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => JSON.parse(line));
}

async function readLegacyMysqlDatabase() {
  const mysqlCfg = {
    bin: (process.env.MYSQL_BIN || 'mysql').trim(),
    host: (process.env.MYSQL_HOST || 'localhost').trim(),
    port: Number.parseInt(process.env.MYSQL_PORT || '3306', 10) || 3306,
    user: (process.env.MYSQL_USER || '').trim(),
    password: process.env.MYSQL_PASSWORD || '',
    database: (process.env.MYSQL_DATABASE || 'zivora_db').trim(),
  };

  if (!mysqlCfg.user || !mysqlCfg.database) {
    throw new Error(
      'MYSQL_USER and MYSQL_DATABASE (plus MYSQL_PASSWORD) must be set in your shell environment to run --from-mysql.'
    );
  }

  const users = await queryMysqlJsonArray(
    mysqlCfg,
    `SELECT JSON_OBJECT(
      'id', id, 'username', username, 'email', email,
      'first_name', first_name, 'last_name', last_name,
      'password', password, 'is_active', is_active,
      'is_staff', is_staff, 'is_superuser', is_superuser,
      'date_joined', DATE_FORMAT(date_joined, '%Y-%m-%dT%H:%i:%s.%fZ'),
      'last_login', IF(last_login IS NULL, NULL, DATE_FORMAT(last_login, '%Y-%m-%dT%H:%i:%s.%fZ'))
    ) FROM auth_user;`
  );

  const conversations = await queryMysqlJsonArray(
    mysqlCfg,
    `SELECT JSON_OBJECT(
      'id', id, 'user_id', user_id, 'title', title,
      'created_at', DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.%fZ'),
      'updated_at', DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.%fZ')
    ) FROM conversations_conversation;`
  );

  const messages = await queryMysqlJsonArray(
    mysqlCfg,
    `SELECT JSON_OBJECT(
      'id', id, 'conversation_id', conversation_id, 'sequence', sequence,
      'role', role, 'content', content, 'provider', provider,
      'model_name', model_name,
      'created_at', DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.%fZ')
    ) FROM conversations_message;`
  );

  const outstanding_tokens = await queryMysqlJsonArray(
    mysqlCfg,
    `SELECT JSON_OBJECT(
      'id', id, 'jti', jti, 'user_id', user_id, 'token', token,
      'created_at', IF(created_at IS NULL, NULL, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.%fZ')),
      'expires_at', DATE_FORMAT(expires_at, '%Y-%m-%dT%H:%i:%s.%fZ')
    ) FROM token_blacklist_outstandingtoken;`
  );

  const blacklisted_tokens = await queryMysqlJsonArray(
    mysqlCfg,
    `SELECT JSON_OBJECT(
      'id', bt.id, 'token_id', bt.token_id, 'jti', ot.jti,
      'user_id', ot.user_id,
      'blacklisted_at', DATE_FORMAT(bt.blacklisted_at, '%Y-%m-%dT%H:%i:%s.%fZ'),
      'expires_at', DATE_FORMAT(ot.expires_at, '%Y-%m-%dT%H:%i:%s.%fZ')
    ) FROM token_blacklist_blacklistedtoken bt
      INNER JOIN token_blacklist_outstandingtoken ot ON ot.id = bt.token_id;`
  );

  return { users, conversations, messages, outstanding_tokens, blacklisted_tokens };
}

async function runCli() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const fromMysql = args.includes('--from-mysql');
  const jsonFlagIndex = args.indexOf('--from-json');
  const jsonPath = jsonFlagIndex >= 0 ? args[jsonFlagIndex + 1] : null;

  if (!fromMysql && !jsonPath) {
    console.error(
      'Usage:\n' +
        '  node scripts/migrateMysqlToMongo.js --from-mysql [--dry-run]\n' +
        '  node scripts/migrateMysqlToMongo.js --from-json <export.json> [--dry-run]'
    );
    process.exit(1);
  }

  const rawData = fromMysql
    ? await readLegacyMysqlDatabase()
    : JSON.parse(await fs.readFile(path.resolve(jsonPath), 'utf8'));

  const transformed = transformMysqlExport(rawData);

  if (dryRun) {
    const preview = await importDataToMongo(null, transformed, { dryRun: true });
    console.log('Dry-run complete (no MongoDB writes performed):', JSON.stringify(preview));
    return;
  }

  const config = loadConfig();
  const database = createMongoDatabase(config.database);
  try {
    const db = await database.connect();
    await ensureIndexes(db);
    const result = await importDataToMongo(database, transformed, { dryRun: false });
    console.log(
      `Migration complete on MongoDB database '${db.databaseName}' (${database.redactedUri}):`,
      JSON.stringify(result)
    );
  } finally {
    await database.close();
  }
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  runCli().catch((err) => {
    console.error(`ERROR: Migration failed: ${err.message}`);
    process.exit(1);
  });
}
