/**
 * Lightweight, faithful in-memory MongoDB database & collection mock for
 * deterministic automated tests (never touches production data).
 */

import { COLLECTIONS } from '../src/config/database.js';

function cloneDoc(doc) {
  if (doc === null || doc === undefined) return doc;
  if (doc instanceof Date) return new Date(doc.getTime());
  if (Array.isArray(doc)) return doc.map(cloneDoc);
  if (typeof doc === 'object') {
    const copy = {};
    for (const [k, v] of Object.entries(doc)) {
      copy[k] = cloneDoc(v);
    }
    return copy;
  }
  return doc;
}

function matchesFilter(doc, filter = {}) {
  for (const [key, expected] of Object.entries(filter)) {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if ('$in' in expected) {
        if (!expected.$in.includes(actual)) return false;
        continue;
      }
    }
    if (actual instanceof Date && expected instanceof Date) {
      if (actual.getTime() !== expected.getTime()) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function compareValues(a, b) {
  const va = a instanceof Date ? a.getTime() : a;
  const vb = b instanceof Date ? b.getTime() : b;
  if (va === vb) return 0;
  if (va === undefined || va === null) return -1;
  if (vb === undefined || vb === null) return 1;
  if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb);
  return va < vb ? -1 : 1;
}

function applyUpdate(doc, update = {}) {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      doc[k] = cloneDoc(v);
    }
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      doc[k] = Number(doc[k] || 0) + Number(v);
    }
  }
  if (update.$max) {
    for (const [k, v] of Object.entries(update.$max)) {
      const current = doc[k];
      if (current === undefined || current === null || v > current) {
        doc[k] = cloneDoc(v);
      }
    }
  }
}

function createMockCollection(name, uniqueKeys = []) {
  const docs = [];
  const createdIndexes = [];

  function assertUniqueConstraints(candidate, ignoreDoc = null) {
    for (const keyFields of uniqueKeys) {
      const conflict = docs.find((existing) => {
        if (existing === ignoreDoc) return false;
        return keyFields.every(
          (field) =>
            candidate[field] !== undefined &&
            existing[field] !== undefined &&
            existing[field] === candidate[field]
        );
      });
      if (conflict) {
        const err = new Error(
          `E11000 duplicate key error collection: ${name} index: ${keyFields.join('_')}`
        );
        err.code = 11000;
        err.keyPattern = Object.fromEntries(keyFields.map((f) => [f, 1]));
        throw err;
      }
    }
  }

  return {
    _docs: docs,
    _indexes: createdIndexes,
    async createIndexes(specs) {
      createdIndexes.push(...specs);
      return specs.map((s) => s.name);
    },
    async findOne(filter = {}) {
      const found = docs.find((d) => matchesFilter(d, filter));
      return found ? cloneDoc(found) : null;
    },
    async insertOne(doc) {
      const copy = cloneDoc(doc);
      assertUniqueConstraints(copy);
      docs.push(copy);
      return { acknowledged: true, insertedId: copy._id };
    },
    async updateOne(filter = {}, update = {}, options = {}) {
      const existing = docs.find((d) => matchesFilter(d, filter));
      if (existing) {
        const candidate = cloneDoc(existing);
        applyUpdate(candidate, update);
        assertUniqueConstraints(candidate, existing);
        Object.keys(existing).forEach((k) => delete existing[k]);
        Object.assign(existing, candidate);
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (options.upsert) {
        const created = {};
        for (const [k, v] of Object.entries(filter)) {
          if (!v || typeof v !== 'object' || v instanceof Date) {
            created[k] = cloneDoc(v);
          }
        }
        applyUpdate(created, update);
        assertUniqueConstraints(created);
        docs.push(created);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    async findOneAndUpdate(filter = {}, update = {}, options = {}) {
      let target = docs.find((d) => matchesFilter(d, filter));
      if (!target) {
        if (!options.upsert) return null;
        target = {};
        for (const [k, v] of Object.entries(filter)) {
          if (!v || typeof v !== 'object' || v instanceof Date) {
            target[k] = cloneDoc(v);
          }
        }
        applyUpdate(target, update);
        assertUniqueConstraints(target);
        docs.push(target);
        return cloneDoc(target);
      }
      const before = cloneDoc(target);
      const candidate = cloneDoc(target);
      applyUpdate(candidate, update);
      assertUniqueConstraints(candidate, target);
      Object.keys(target).forEach((k) => delete target[k]);
      Object.assign(target, candidate);
      return options.returnDocument === 'before' ? before : cloneDoc(target);
    },
    async deleteOne(filter = {}) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) {
        docs.splice(idx, 1);
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    },
    async deleteMany(filter = {}) {
      let deletedCount = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (matchesFilter(docs[i], filter)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
    async countDocuments(filter = {}) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
    find(filter = {}) {
      let results = docs.filter((d) => matchesFilter(d, filter)).map(cloneDoc);
      const cursor = {
        sort(spec = {}) {
          const entries = Object.entries(spec);
          results.sort((a, b) => {
            for (const [field, dir] of entries) {
              const cmp = compareValues(a[field], b[field]);
              if (cmp !== 0) return dir < 0 ? -cmp : cmp;
            }
            return 0;
          });
          return cursor;
        },
        skip(n) {
          results = results.slice(n);
          return cursor;
        },
        limit(n) {
          results = results.slice(0, n);
          return cursor;
        },
        async toArray() {
          return results.map(cloneDoc);
        },
      };
      return cursor;
    },
    aggregate(pipeline = []) {
      let current = docs.map(cloneDoc);
      for (const stage of pipeline) {
        if (stage.$match) {
          current = current.filter((d) => matchesFilter(d, stage.$match));
        } else if (stage.$group) {
          const groups = new Map();
          const groupKeyField = String(stage.$group._id || '').replace(/^\$/, '');
          for (const doc of current) {
            const key = doc[groupKeyField];
            const entry = groups.get(key) || { _id: key, count: 0 };
            if (stage.$group.count?.$sum === 1) {
              entry.count += 1;
            }
            groups.set(key, entry);
          }
          current = Array.from(groups.values());
        }
      }
      return {
        async toArray() {
          return current;
        },
      };
    },
  };
}

export function createInMemoryMongoDatabase({ version = '8.0.0-mock', failBuildInfo = false } = {}) {
  const collections = new Map([
    [COLLECTIONS.counters, createMockCollection(COLLECTIONS.counters, [['_id']])],
    [
      COLLECTIONS.users,
      createMockCollection(COLLECTIONS.users, [['_id'], ['id'], ['username'], ['email_lower']]),
    ],
    [COLLECTIONS.outstandingTokens, createMockCollection(COLLECTIONS.outstandingTokens, [['jti']])],
    [COLLECTIONS.blacklistedTokens, createMockCollection(COLLECTIONS.blacklistedTokens, [['jti']])],
    [COLLECTIONS.conversations, createMockCollection(COLLECTIONS.conversations, [['_id']])],
    [
      COLLECTIONS.messages,
      createMockCollection(COLLECTIONS.messages, [['_id'], ['conversation_id', 'sequence']]),
    ],
  ]);

  const db = {
    databaseName: 'zivora_test_db',
    collection(name) {
      if (!collections.has(name)) {
        collections.set(name, createMockCollection(name));
      }
      return collections.get(name);
    },
    async command(cmd) {
      if (cmd?.ping) {
        return { ok: 1 };
      }
      throw new Error(`Unsupported mock command: ${JSON.stringify(cmd)}`);
    },
    admin() {
      return {
        async command(cmd) {
          if (cmd?.buildInfo) {
            if (failBuildInfo) {
              throw new Error('not authorized on admin to execute command buildInfo');
            }
            return { ok: 1, version };
          }
          throw new Error(`Unsupported mock admin command: ${JSON.stringify(cmd)}`);
        },
      };
    },
    listCollections() {
      return {
        async toArray() {
          return Array.from(collections.keys()).map((name) => ({ name }));
        },
      };
    },
  };

  return {
    dbName: db.databaseName,
    redactedUri: 'mongodb://***:***@127.0.0.1:27017',
    _collections: collections,
    async connect() {
      return db;
    },
    async getDb() {
      return db;
    },
    async getCollection(name) {
      return db.collection(name);
    },
    async close() {},
  };
}
