import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createApp } from '../src/app.js';
import { COLLECTIONS } from '../src/config/database.js';
import { AITimeoutError } from '../src/services/ai/exceptions.js';
import { createInMemoryMongoDatabase } from './mockMongoDatabase.mjs';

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
      uri: 'mongodb://127.0.0.1:27017',
      dbName: 'zivora_test_db',
      maxPoolSize: 5,
      serverSelectionTimeoutMs: 2000,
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

describe('ZIVORA Node.js + MongoDB REST API Contract Compatibility', () => {
  let server;
  let baseUrl;
  let mockDb;
  let aiCalls;
  let aiHandler;

  beforeEach(async () => {
    mockDb = createInMemoryMongoDatabase();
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
      database: mockDb,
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

  it('serves /api/health/ with MongoDB status, Asia/Kolkata timezone, and CORS allowlist', async () => {
    const ok = await req('/health/', { origin: 'http://localhost:5173' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.status, 'ok');
    assert.equal(ok.data.database.status, 'connected');
    assert.equal(ok.data.database.engine, 'mongodb');
    assert.equal(ok.data.timezone, 'Asia/Kolkata');
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const blockedOrigin = await req('/health/', { origin: 'https://evil.example.com' });
    assert.equal(blockedOrigin.headers.get('access-control-allow-origin'), null);
  });

  it('completes full register, login, profile GET/PATCH, token verify, refresh rotation, and logout blacklist', async () => {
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
    assert.equal(typeof reg.data.user.id, 'number');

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

    const login = await req('/accounts/login/', {
      method: 'POST',
      body: { username: 'alice', password: 'StrongPassword#2026!' },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.access);
    assert.ok(login.data.refresh);
    assert.equal(login.data.user.username, 'alice');

    const verify = await req('/accounts/token/verify/', {
      method: 'POST',
      body: { token: login.data.access },
    });
    assert.equal(verify.status, 200);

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

    // Refresh token rotation
    const refreshed = await req('/accounts/token/refresh/', {
      method: 'POST',
      body: { refresh: login.data.refresh },
    });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.data.access);
    assert.notEqual(refreshed.data.refresh, login.data.refresh);

    // Old refresh token is blacklisted in MongoDB -> 401
    const replayOld = await req('/accounts/token/refresh/', {
      method: 'POST',
      body: { refresh: login.data.refresh },
    });
    assert.equal(replayOld.status, 401);

    // Logout blacklists active refresh token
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

  it('supports conversation CRUD, multi-turn Gemini send, identical-timestamp ordering, cascade delete, and cross-user 404 isolation', async () => {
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

    const turn1 = await req('/conversations/send/', {
      method: 'POST',
      token: tokenA,
      body: { prompt: 'What is MongoDB?' },
    });
    assert.equal(turn1.status, 201);
    const convId = turn1.data.conversation.id;
    assert.match(convId, /^[0-9a-f-]{36}$/);
    assert.equal(turn1.data.user_message.role, 'user');
    assert.equal(turn1.data.assistant_message.role, 'assistant');
    assert.equal(turn1.data.assistant_message.provider, 'gemini');
    assert.deepEqual(aiCalls[0].history, []);

    const turn2 = await req(`/conversations/${convId}/send/`, {
      method: 'POST',
      token: tokenA,
      body: { prompt: 'How do MongoDB indexes work?' },
    });
    assert.equal(turn2.status, 201);
    assert.deepEqual(aiCalls[1].history, [
      { role: 'user', content: 'What is MongoDB?' },
      { role: 'assistant', content: 'Gemini reply to: What is MongoDB?' },
    ]);

    // Force identical created_at timestamp across all 4 messages to verify sequence tie-breaking
    const identicalTime = new Date('2026-12-18T00:00:00.000Z');
    const msgCol = mockDb._collections.get(COLLECTIONS.messages);
    msgCol._docs.forEach((m) => {
      m.created_at = identicalTime;
    });

    const detail = await req(`/conversations/${convId}/`, { token: tokenA });
    assert.equal(detail.status, 200);
    assert.deepEqual(
      detail.data.messages.map((m) => m.role),
      ['user', 'assistant', 'user', 'assistant']
    );

    const listA = await req('/conversations/', { token: tokenA });
    assert.equal(listA.status, 200);
    assert.equal(listA.data.count, 1);
    assert.equal(listA.data.results[0].message_count, 4);

    const renamed = await req(`/conversations/${convId}/`, {
      method: 'PATCH',
      token: tokenA,
      body: { title: 'MongoDB Notes' },
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.title, 'MongoDB Notes');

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

    // Delete conversation and verify cascade deletion of messages
    const del = await req(`/conversations/${convId}/`, {
      method: 'DELETE',
      token: tokenA,
    });
    assert.equal(del.status, 204);
    assert.equal((await req(`/conversations/${convId}/`, { token: tokenA })).status, 404);
    assert.equal(msgCol._docs.filter((m) => m.conversation_id === convId).length, 0);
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

    const { app } = createApp({ config: tightConfig, database: mockDb });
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

  it('returns 503 database_unavailable instead of 500 when MongoDB is unreachable', async () => {
    const downDb = {
      async getDb() {
        const err = new Error('Server selection timed out');
        err.name = 'MongoServerSelectionError';
        throw err;
      },
      async getCollection() {
        const err = new Error('Server selection timed out');
        err.name = 'MongoServerSelectionError';
        throw err;
      },
      async close() {},
    };
    const { app } = createApp({ config: buildTestConfig(), database: downDb });
    const downServer = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${downServer.address().port}/api/accounts/login/`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'StrongPassword#2026!' }),
      });
      const body = await res.json();
      assert.equal(res.status, 503);
      assert.equal(body.code, 'database_unavailable');
    } finally {
      await new Promise((resolve) => downServer.close(resolve));
    }
  });
});
