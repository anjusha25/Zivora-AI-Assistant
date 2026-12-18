import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  ApiError,
  apiRequest,
  setAuthExpiredHandler,
} from '../apiClient.js';
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
} from '../authService.js';
import {
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  renameConversation,
  sendChatMessage,
} from '../chatService.js';
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setTokens,
} from '../tokenStorage.js';

function createMemorySessionStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

function jsonResponse(body, status = 200) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ZIVORA Frontend API Services & JWT Refresh', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    globalThis.window = { sessionStorage: createMemorySessionStorage() };
    clearTokens();
    setAuthExpiredHandler(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    clearTokens();
    setAuthExpiredHandler(null);
  });

  it('registers, logs in, fetches profile with Bearer JWT, and logs out cleanly', async () => {
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body });
      if (url.endsWith('/accounts/register/')) {
        return jsonResponse({ user: { id: 1, username: 'alice', email: 'alice@zivora.local' } }, 201);
      }
      if (url.endsWith('/accounts/login/')) {
        return jsonResponse({
          access: 'access-v1',
          refresh: 'refresh-v1',
          user: { id: 1, username: 'alice', email: 'alice@zivora.local' },
        });
      }
      if (url.endsWith('/accounts/me/')) {
        assert.equal(opts.headers.Authorization, 'Bearer access-v1');
        return jsonResponse({ id: 1, username: 'alice', email: 'alice@zivora.local' });
      }
      if (url.endsWith('/accounts/logout/')) {
        assert.equal(opts.headers.Authorization, 'Bearer access-v1');
        assert.deepEqual(JSON.parse(opts.body), { refresh: 'refresh-v1' });
        return jsonResponse({ detail: 'Successfully logged out.' });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const reg = await registerUser({
      username: 'alice',
      email: 'alice@zivora.local',
      password: 'StrongPassword#2026!',
      passwordConfirm: 'StrongPassword#2026!',
    });
    assert.equal(reg.user.username, 'alice');

    const login = await loginUser({ username: 'alice', password: 'StrongPassword#2026!' });
    assert.equal(login.user.username, 'alice');
    assert.equal(getAccessToken(), 'access-v1');
    assert.equal(getRefreshToken(), 'refresh-v1');

    const me = await fetchCurrentUser();
    assert.equal(me.email, 'alice@zivora.local');

    await logoutUser();
    assert.equal(getAccessToken(), null);
    assert.equal(getRefreshToken(), null);
    assert.equal(calls.length, 4);
  });

  it('refreshes expired access token once across concurrent 401 requests and retries', async () => {
    setTokens({ access: 'expired-access', refresh: 'valid-refresh' });

    let refreshCount = 0;
    globalThis.fetch = async (url, opts) => {
      if (url.endsWith('/accounts/token/refresh/')) {
        refreshCount += 1;
        assert.deepEqual(JSON.parse(opts.body), { refresh: 'valid-refresh' });
        return jsonResponse({
          access: 'fresh-access',
          refresh: 'rotated-refresh',
        });
      }

      if (opts.headers.Authorization === 'Bearer expired-access') {
        return jsonResponse({ error: 'Token expired', code: 'authentication_error' }, 401);
      }

      assert.equal(opts.headers.Authorization, 'Bearer fresh-access');
      return jsonResponse({ results: [{ id: 'c1', title: 'Restored Chat' }] });
    };

    const [res1, res2] = await Promise.all([
      listConversations(),
      listConversations(),
    ]);

    assert.equal(refreshCount, 1);
    assert.equal(getAccessToken(), 'fresh-access');
    assert.equal(getRefreshToken(), 'rotated-refresh');
    assert.equal(res1[0].title, 'Restored Chat');
    assert.equal(res2[0].title, 'Restored Chat');
  });

  it('clears tokens and notifies authExpiredHandler when refresh token is invalid', async () => {
    setTokens({ access: 'expired-access', refresh: 'dead-refresh' });

    let expiredNotified = false;
    setAuthExpiredHandler(() => {
      expiredNotified = true;
    });

    globalThis.fetch = async (url) => {
      if (url.endsWith('/accounts/token/refresh/')) {
        return jsonResponse({ error: 'Token blacklisted', code: 'authentication_error' }, 401);
      }
      return jsonResponse({ error: 'Unauthorized', code: 'authentication_error' }, 401);
    };

    await assert.rejects(
      () => apiRequest('/conversations/'),
      (err) => err instanceof ApiError && err.status === 401
    );

    assert.equal(expiredNotified, true);
    assert.equal(getAccessToken(), null);
    assert.equal(getRefreshToken(), null);
  });

  it('performs conversation CRUD and sends new and continuing messages via Django API', async () => {
    setTokens({ access: 'valid-access', refresh: 'valid-refresh' });

    const seen = [];
    globalThis.fetch = async (url, opts) => {
      seen.push(`${opts.method} ${url}`);
      if (opts.method === 'POST' && url.endsWith('/conversations/')) {
        return jsonResponse({ id: 'conv-1', title: 'New Conversation' }, 201);
      }
      if (opts.method === 'GET' && url.endsWith('/conversations/conv-1/')) {
        return jsonResponse({
          id: 'conv-1',
          title: 'Architecture',
          messages: [{ id: 'm1', role: 'user', content: 'Hi' }],
        });
      }
      if (opts.method === 'PATCH' && url.endsWith('/conversations/conv-1/')) {
        return jsonResponse({ id: 'conv-1', title: 'Renamed Chat' });
      }
      if (opts.method === 'POST' && url.endsWith('/conversations/send/')) {
        return jsonResponse(
          {
            conversation: { id: 'conv-2', title: 'Hello Gemini' },
            user_message: { id: 'u1', role: 'user', content: 'Hello Gemini' },
            assistant_message: {
              id: 'a1',
              role: 'assistant',
              content: 'Gemini live reply',
              provider: 'gemini',
              model_name: 'gemini-2.5-flash',
            },
          },
          201
        );
      }
      if (opts.method === 'POST' && url.endsWith('/conversations/conv-2/send/')) {
        return jsonResponse(
          {
            conversation: { id: 'conv-2', title: 'Hello Gemini' },
            user_message: { id: 'u2', role: 'user', content: 'Follow up' },
            assistant_message: {
              id: 'a2',
              role: 'assistant',
              content: 'Follow-up Gemini reply',
              provider: 'gemini',
              model_name: 'gemini-2.5-flash',
            },
          },
          201
        );
      }
      if (opts.method === 'DELETE' && url.endsWith('/conversations/conv-1/')) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected call: ${opts.method} ${url}`);
    };

    const created = await createConversation();
    assert.equal(created.id, 'conv-1');

    const detail = await getConversation('conv-1');
    assert.equal(detail.messages.length, 1);

    const renamed = await renameConversation('conv-1', 'Renamed Chat');
    assert.equal(renamed.title, 'Renamed Chat');

    const firstTurn = await sendChatMessage({ prompt: 'Hello Gemini' });
    assert.equal(firstTurn.assistant_message.content, 'Gemini live reply');
    assert.equal(firstTurn.assistant_message.model_name, 'gemini-2.5-flash');

    const secondTurn = await sendChatMessage({
      prompt: 'Follow up',
      conversationId: 'conv-2',
    });
    assert.equal(secondTurn.assistant_message.content, 'Follow-up Gemini reply');

    const deleted = await deleteConversation('conv-1');
    assert.equal(deleted, null);
    assert.equal(seen.length, 6);
  });

  it('normalizes 400 validation details, 429 rate limits, and network errors cleanly', async () => {
    setTokens({ access: 'valid-access', refresh: 'valid-refresh' });

    globalThis.fetch = async () =>
      jsonResponse(
        {
          error: 'Invalid request data.',
          code: 'validation_error',
          details: { password_confirm: ['Passwords do not match.'] },
        },
        400
      );

    await assert.rejects(
      () => apiRequest('/accounts/register/', { method: 'POST', auth: false, body: {} }),
      (err) =>
        err instanceof ApiError &&
        err.status === 400 &&
        err.code === 'validation_error' &&
        err.message.includes('Passwords do not match.')
    );

    globalThis.fetch = async () =>
      jsonResponse(
        {
          error: 'Too many requests.',
          code: 'rate_limit_exceeded',
          retry_after: 30,
        },
        429
      );

    await assert.rejects(
      () => apiRequest('/conversations/send/', { method: 'POST', body: { prompt: 'Hi' } }),
      (err) =>
        err instanceof ApiError &&
        err.status === 429 &&
        err.code === 'rate_limit_exceeded' &&
        err.retryAfter === 30
    );

    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };

    await assert.rejects(
      () => apiRequest('/conversations/'),
      (err) =>
        err instanceof ApiError &&
        err.status === 0 &&
        err.code === 'network_error' &&
        err.message.includes('Unable to reach the ZIVORA backend server')
    );
  });
});
