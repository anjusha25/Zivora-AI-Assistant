import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createApp } from '../src/app.js';
import { AITimeoutError } from '../src/services/ai/exceptions.js';

/**
 * Lightweight in-memory mock of the 5 Django-compatible MySQL tables used by
 * the Node.js services, allowing complete HTTP contract testing without
 * requiring a live MySQL instance.
 */
function createInMemoryMysqlPool() {
  let nextUserId = 1;
  let nextTokenId = 1;
  let nextBlacklistId = 1;

  const users = [];
  const outstandingTokens = [];
  const blacklistedTokens = [];
  const conversations = [];
  const messages = [];

  async function query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q.startsWith('SELECT 1 AS ok, VERSION() AS version')) {
      return [[{ ok: 1, version: '8.0.46-mock' }]];
    }

    // --- auth_user ---
    if (q.startsWith('SELECT id, username, email, first_name, last_name, date_joined, last_login, is_active FROM auth_user WHERE id = ?')) {
      const found = users.find((u) => u.id === params[0] && u.is_active === 1);
      return [found ? [{ ...found }] : []];
    }
    if (q.startsWith('SELECT id FROM auth_user WHERE username = ?')) {
      const found = users.find((u) => u.username === params[0]);
      return [found ? [{ id: found.id }] : []];
    }
    if (q.startsWith('SELECT id FROM auth_user WHERE LOWER(email) = ?')) {
      const found = users.find((u) => u.email.toLowerCase() === params[0]);
      return [found ? [{ id: found.id }] : []];
    }
    if (q.startsWith('INSERT INTO auth_user')) {
      const user = {
        id: nextUserId++,
        password: params[0],
        last_login: null,
        is_superuser: 0,
        username: params[1],
        first_name: params[2],
        last_name: params[3],
        email: params[4],
        is_staff: 0,
        is_active: 1,
        date_joined: params[5],
      };
      users.push(user);
      return [{ insertId: user.id }];
    }
    if (q.startsWith('SELECT id, username, email, first_name, last_name, password, date_joined, last_login, is_active FROM auth_user WHERE username = ?')) {
      const found = users.find((u) => u.username === params[0]);
      return [found ? [{ ...found }] : []];
    }
    if (q.startsWith('UPDATE auth_user SET last_login = ? WHERE id = ?')) {
      const found = users.find((u) => u.id === params[1]);
      if (found) found.last_login = params[0];
      return [{ affectedRows: found ? 1 : 0 }];
    }
    if (q.startsWith('UPDATE auth_user SET')) {
      const userId = params[params.length - 1];
      const found = users.find((u) => u.id === userId);
      if (found) {
        const setPart = q.slice('UPDATE auth_user SET '.length, q.indexOf(' WHERE '));
        const cols = setPart.split(',').map((s) => s.trim().split('=')[0].trim());
        cols.forEach((col, idx) => {
          found[col] = params[idx];
        });
      }
      return [{ affectedRows: found ? 1 : 0 }];
    }

    // --- token_blacklist ---
    if (q.startsWith('INSERT INTO token_blacklist_outstandingtoken')) {
      const [token, created_at, expires_at, user_id, jti] = params;
      const existing = outstandingTokens.find((t) => t.jti === jti);
      if (existing) {
        existing.token = token;
      } else {
        outstandingTokens.push({
          id: nextTokenId++,
          token,
          created_at,
          expires_at,
          user_id,
          jti,
        });
      }
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith('SELECT bt.id FROM token_blacklist_blacklistedtoken bt')) {
      const ot = outstandingTokens.find((t) => t.jti === params[0]);
      if (!ot) return [[]];
      const bt = blacklistedTokens.find((b) => b.token_id === ot.id);
      return [bt ? [{ id: bt.id }] : []];
    }
    if (q.startsWith('SELECT id FROM token_blacklist_outstandingtoken WHERE jti = ?')) {
      const ot = outstandingTokens.find((t) => t.jti === params[0]);
      return [ot ? [{ id: ot.id }] : []];
    }
    if (q.startsWith('INSERT IGNORE INTO token_blacklist_blacklistedtoken')) {
      const [blacklisted_at, token_id] = params;
      if (!blacklistedTokens.some((b) => b.token_id === token_id)) {
        blacklistedTokens.push({ id: nextBlacklistId++, blacklisted_at, token_id });
      }
      return [{ affectedRows: 1 }];
    }

    // --- conversations_conversation ---
    if (q.startsWith('SELECT id, user_id, title, created_at, updated_at FROM conversations_conversation WHERE id = ? AND user_id = ?')) {
      const found = conversations.find((c) => c.id === params[0] && c.user_id === params[1]);
      return [found ? [{ ...found }] : []];
    }
    if (q.startsWith('SELECT COUNT(*) AS total FROM conversations_conversation WHERE user_id = ?')) {
      const total = conversations.filter((c) => c.user_id === params[0]).length;
      return [[{ total }]];
    }
    if (q.startsWith('SELECT c.id, c.title, c.created_at, c.updated_at, COUNT(m.id) AS message_count FROM conversations_conversation')) {
      const [userId, limit, offset] = params;
      const owned = conversations
        .filter((c) => c.user_id === userId)
        .sort((a, b) => b.updated_at - a.updated_at || b.created_at - a.created_at)
        .slice(offset, offset + limit)
        .map((c) => ({
          ...c,
          message_count: messages.filter((m) => m.conversation_id === c.id).length,
        }));
      return [owned];
    }
    if (q.startsWith('INSERT INTO conversations_conversation')) {
      const [id, title, created_at, updated_at, user_id] = params;
      conversations.push({ id, title, created_at, updated_at, user_id });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith('UPDATE conversations_conversation SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?')) {
      const found = conversations.find((c) => c.id === params[2] && c.user_id === params[3]);
      if (found) {
        found.title = params[0];
        found.updated_at = params[1];
      }
      return [{ affectedRows: found ? 1 : 0 }];
    }
    if (q.startsWith('UPDATE conversations_conversation SET title = ?, updated_at = ? WHERE id = ?')) {
      const found = conversations.find((c) => c.id === params[2]);
      if (found) {
        found.title = params[0];
        found.updated_at = params[1];
      }
      return [{ affectedRows: found ? 1 : 0 }];
    }
    if (q.startsWith('UPDATE conversations_conversation SET updated_at = ? WHERE id = ?')) {
      const found = conversations.find((c) => c.id === params[1]);
      if (found) {
        found.updated_at = params[0];
      }
      return [{ affectedRows: found ? 1 : 0 }];
    }
    if (q.startsWith('SELECT id FROM conversations_conversation WHERE id = ? FOR UPDATE')) {
      const found = conversations.find((c) => c.id === params[0]);
      return [found ? [{ id: found.id }] : []];
    }
    if (q.startsWith('DELETE FROM conversations_conversation WHERE id = ? AND user_id = ?')) {
      const idx = conversations.findIndex((c) => c.id === params[0] && c.user_id === params[1]);
      if (idx >= 0) conversations.splice(idx, 1);
      return [{ affectedRows: idx >= 0 ? 1 : 0 }];
    }

    // --- conversations_message ---
    if (q.startsWith('SELECT COALESCE(MAX(sequence), 0) AS max_seq FROM conversations_message')) {
      const convMsgs = messages.filter((m) => m.conversation_id === params[0]);
      const maxSeq = convMsgs.reduce((max, m) => Math.max(max, m.sequence), 0);
      return [[{ max_seq: maxSeq }]];
    }
    if (q.startsWith('INSERT INTO conversations_message')) {
      const [id, role, content, provider, model_name, created_at, conversation_id, sequence] = params;
      messages.push({ id, role, content, provider, model_name, created_at, conversation_id, sequence });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith('SELECT id, conversation_id, sequence, role, content, provider, model_name, created_at FROM conversations_message')) {
      const ordered = messages
        .filter((m) => m.conversation_id === params[0])
        .sort(
          (a, b) =>
            a.created_at - b.created_at ||
            a.sequence - b.sequence ||
            a.id.localeCompare(b.id)
        );
      return [ordered.map((m) => ({ ...m }))];
    }
    if (q.startsWith('SELECT role, content FROM conversations_message')) {
      const ordered = messages
        .filter((m) => m.conversation_id === params[0])
        .sort(
          (a, b) =>
            a.created_at - b.created_at ||
            a.sequence - b.sequence ||
            a.id.localeCompare(b.id)
        );
      return [ordered.map((m) => ({ role: m.role, content: m.content }))];
    }
    if (q.startsWith('DELETE FROM conversations_message WHERE conversation_id = ?')) {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i].conversation_id === params[0]) {
          messages.splice(i, 1);
        }
      }
      return [{ affectedRows: 1 }];
    }

    throw new Error(`Unhandled mock SQL: ${q}`);
  }

  return {
    query,
    _messages: messages,
    async getConnection() {
      return {
        query,
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
      };
    },
    async end() {},
  };
}

function buildTestConfig(overrides = {}) {
  return {
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    host: '127.0.0.1',
    timeZone: 'Asia/Kolkata',
    jwt: {
      secret: 'node-test-jwt-secret-key-for-contract-tests-123456',
      accessLifetimeMinutes: 30,
      refreshLifetimeDays: 7,
    },
    database: {
      name: 'zivora_db',
      user: 'zivora_user',
      password: '',
      host: 'localhost',
      port: 3306,
      connectionLimit: 5,
    },
    ai: {
      provider: 'gemini',
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-3.5-flash-lite',
      timeoutSeconds: 10,
      maxRetries: 0,
      retryBackoffSeconds: 0,
    },
    cors: {
      allowedOrigins: ['http://localhost:5173'],
    },
    throttles: {
      anon: { max: 100, windowMs: 60_000 },
      user: { max: 200, windowMs: 60_000 },
      auth: { max: 50, windowMs: 60_000 },
      aiChat: { max: 50, windowMs: 60_000 },
    },
    ...overrides,
  };
}

describe('ZIVORA Node.js REST API Contract Compatibility', () => {
  let server;
  let baseUrl;
  let mockPool;
  let aiCalls;
  let aiHandler;

  beforeEach(async () => {
    mockPool = createInMemoryMysqlPool();
    aiCalls = [];
    aiHandler = async (prompt, options) => {
      aiCalls.push({ prompt, history: options.history });
      return {
        text: `Gemini reply to: ${prompt}`,
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        usage: { total_token_count: 18 },
      };
    };

    const { app } = createApp({
      config: buildTestConfig(),
      pool: mockPool,
      aiService: {
        generateReply: (prompt, options) => aiHandler(prompt, options),
      },
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  async function req(path, { method = 'GET', body, token, origin } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (origin) headers.Origin = origin;

    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, headers: res.headers, data };
  }

  it('serves /api/health/ with MySQL status, Asia/Kolkata timezone, and CORS allowlist', async () => {
    const ok = await req('/health/', { origin: 'http://localhost:5173' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.status, 'ok');
    assert.equal(ok.data.database.engine, 'mysql');
    assert.equal(ok.data.timezone, 'Asia/Kolkata');
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const blockedOrigin = await req('/health/', { origin: 'https://evil.example.com' });
    assert.equal(blockedOrigin.headers.get('access-control-allow-origin'), null);
  });

  it('completes full register, login, profile GET/PATCH, token verify, refresh rotation, and logout blacklist', async () => {
    // 1. Register
    const reg = await req('/accounts/register/', {
      method: 'POST',
      body: {
        username: 'alice',
        email: 'Alice@Zivora.local',
        first_name: 'Alice',
        last_name: 'Dev',
        password: 'StrongPassword#2026!',
        password_confirm: 'StrongPassword#2026!',
      },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.username, 'alice');
    assert.equal(reg.data.user.email, 'alice@zivora.local');

    // Duplicate email rejected with DRF-compatible validation_error envelope
    const dup = await req('/accounts/register/', {
      method: 'POST',
      body: {
        username: 'alice2',
        email: 'alice@zivora.local',
        password: 'StrongPassword#2026!',
        password_confirm: 'StrongPassword#2026!',
      },
    });
    assert.equal(dup.status, 400);
    assert.equal(dup.data.code, 'validation_error');
    assert.ok(dup.data.details.email);

    // 2. Login via /accounts/login/
    const login = await req('/accounts/login/', {
      method: 'POST',
      body: { username: 'alice', password: 'StrongPassword#2026!' },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.access);
    assert.ok(login.data.refresh);
    assert.equal(login.data.user.username, 'alice');

    // 3. Verify token
    const verify = await req('/accounts/token/verify/', {
      method: 'POST',
      body: { token: login.data.access },
    });
    assert.equal(verify.status, 200);

    // 4. Profile GET & PATCH
    const unauthMe = await req('/accounts/me/');
    assert.equal(unauthMe.status, 401);
    assert.equal(unauthMe.data.code, 'authentication_error');

    const me = await req('/accounts/me/', { token: login.data.access });
    assert.equal(me.status, 200);
    assert.equal(me.data.username, 'alice');

    const patched = await req('/accounts/me/', {
      method: 'PATCH',
      token: login.data.access,
      body: { first_name: 'Alicia' },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.first_name, 'Alicia');

    // 5. Refresh token rotation
    const refreshed = await req('/accounts/token/refresh/', {
      method: 'POST',
      body: { refresh: login.data.refresh },
    });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.data.access);
    assert.notEqual(refreshed.data.refresh, login.data.refresh);

    // Old refresh token is now blacklisted -> 401
    const replayOld = await req('/accounts/token/refresh/', {
      method: 'POST',
      body: { refresh: login.data.refresh },
    });
    assert.equal(replayOld.status, 401);

    // 6. Logout blacklists active refresh token
    const logout = await req('/accounts/logout/', {
      method: 'POST',
      token: refreshed.data.access,
      body: { refresh: refreshed.data.refresh },
    });
    assert.equal(logout.status, 200);
    assert.equal(logout.data.detail, 'Successfully logged out.');

    const afterLogout = await req('/accounts/token/refresh/', {
      method: 'POST',
      body: { refresh: refreshed.data.refresh },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('supports conversation CRUD, multi-turn Gemini send, identical-timestamp ordering, and cross-user 404 isolation', async () => {
    // Register & login User A and User B
    await req('/accounts/register/', {
      method: 'POST',
      body: {
        username: 'user_a',
        email: 'a@zivora.local',
        password: 'StrongPassword#A2026!',
        password_confirm: 'StrongPassword#A2026!',
      },
    });
    await req('/accounts/register/', {
      method: 'POST',
      body: {
        username: 'user_b',
        email: 'b@zivora.local',
        password: 'StrongPassword#B2026!',
        password_confirm: 'StrongPassword#B2026!',
      },
    });
    const tokenA = (
      await req('/accounts/login/', {
        method: 'POST',
        body: { username: 'user_a', password: 'StrongPassword#A2026!' },
      })
    ).data.access;
    const tokenB = (
      await req('/accounts/login/', {
        method: 'POST',
        body: { username: 'user_b', password: 'StrongPassword#B2026!' },
      })
    ).data.access;

    // Send first prompt -> auto-creates conversation + persists user & assistant messages
    const turn1 = await req('/conversations/send/', {
      method: 'POST',
      token: tokenA,
      body: { prompt: 'What is Node.js?' },
    });
    assert.equal(turn1.status, 201);
    const convId = turn1.data.conversation.id;
    assert.equal(turn1.data.user_message.role, 'user');
    assert.equal(turn1.data.assistant_message.role, 'assistant');
    assert.equal(turn1.data.assistant_message.provider, 'gemini');
    assert.deepEqual(aiCalls[0].history, []);

    // Continue conversation -> forwards prior chronological history
    const turn2 = await req(`/conversations/${convId}/send/`, {
      method: 'POST',
      token: tokenA,
      body: { prompt: 'How does Express work?' },
    });
    assert.equal(turn2.status, 201);
    assert.deepEqual(aiCalls[1].history, [
      { role: 'user', content: 'What is Node.js?' },
      { role: 'assistant', content: 'Gemini reply to: What is Node.js?' },
    ]);

    // Force identical created_at timestamp across all 4 messages to test tie-breaking
    const identicalTime = new Date('2026-12-18T00:00:00.000Z');
    mockPool._messages.forEach((m) => {
      m.created_at = identicalTime;
    });

    const detail = await req(`/conversations/${convId}/`, { token: tokenA });
    assert.equal(detail.status, 200);
    assert.deepEqual(
      detail.data.messages.map((m) => m.role),
      ['user', 'assistant', 'user', 'assistant']
    );

    // List endpoint returns DRF paginated shape
    const listA = await req('/conversations/', { token: tokenA });
    assert.equal(listA.status, 200);
    assert.equal(listA.data.count, 1);
    assert.equal(listA.data.results[0].message_count, 4);

    // Rename conversation
    const renamed = await req(`/conversations/${convId}/`, {
      method: 'PATCH',
      token: tokenA,
      body: { title: 'Node & Express Notes' },
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.title, 'Node & Express Notes');

    // Cross-user isolation: User B receives 404 on every operation against User A's conversation
    assert.equal((await req('/conversations/', { token: tokenB })).data.count, 0);
    assert.equal((await req(`/conversations/${convId}/`, { token: tokenB })).status, 404);
    assert.equal(
      (
        await req(`/conversations/${convId}/`, {
          method: 'PATCH',
          token: tokenB,
          body: { title: 'Hijack' },
        })
      ).status,
      404
    );
    assert.equal(
      (await req(`/conversations/${convId}/`, { method: 'DELETE', token: tokenB })).status,
      404
    );
    assert.equal(
      (await req(`/conversations/${convId}/messages/`, { token: tokenB })).status,
      404
    );
    assert.equal(
      (
        await req(`/conversations/${convId}/send/`, {
          method: 'POST',
          token: tokenB,
          body: { prompt: 'Hijack' },
        })
      ).status,
      404
    );

    // Direct /api/ai/generate/ + safe AI error mapping
    const genOk = await req('/ai/generate/', {
      method: 'POST',
      token: tokenA,
      body: { prompt: 'Summarize ZIVORA.' },
    });
    assert.equal(genOk.status, 200);
    assert.equal(genOk.data.provider, 'gemini');

    aiHandler = async () => {
      throw new AITimeoutError('Google Gemini request timed out.');
    };
    const genTimeout = await req('/ai/generate/', {
      method: 'POST',
      token: tokenA,
      body: { prompt: 'Slow prompt' },
    });
    assert.equal(genTimeout.status, 504);
    assert.equal(genTimeout.data.code, 'ai_timeout');

    // Delete conversation cleanly
    const del = await req(`/conversations/${convId}/`, {
      method: 'DELETE',
      token: tokenA,
    });
    assert.equal(del.status, 204);
    assert.equal((await req(`/conversations/${convId}/`, { token: tokenA })).status, 404);
  });

  it('enforces scoped rate limiting with 429 JSON envelope', async () => {
    const tightConfig = buildTestConfig({
      throttles: {
        anon: { max: 100, windowMs: 60_000 },
        user: { max: 200, windowMs: 60_000 },
        auth: { max: 2, windowMs: 60_000 },
        aiChat: { max: 2, windowMs: 60_000 },
      },
    });

    const { app } = createApp({ config: tightConfig, pool: mockPool });
    const limitedServer = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${limitedServer.address().port}/api/accounts/login/`;

    try {
      const r1 = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const r2 = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const r3 = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const r3Body = await r3.json();

      assert.equal(r1.status, 400);
      assert.equal(r2.status, 400);
      assert.equal(r3.status, 429);
      assert.equal(r3Body.code, 'rate_limit_exceeded');
      assert.equal(typeof r3Body.retry_after, 'number');
    } finally {
      await new Promise((resolve) => limitedServer.close(resolve));
    }
  });
});
