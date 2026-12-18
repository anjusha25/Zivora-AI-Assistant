import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  AIAuthenticationError,
  AIConfigurationError,
  AIRateLimitError,
  AIResponseError,
  AIService,
  AITimeoutError,
  GeminiProvider,
  createAiProvider,
  getRegisteredProviders,
} from '../src/services/ai/index.js';

function createSilentLogger() {
  const logs = [];
  return {
    logs,
    warn: (msg) => logs.push(String(msg)),
    error: (msg) => logs.push(String(msg)),
  };
}

describe('ZIVORA Node.js AI Service Layer (Google Gemini)', () => {
  it('registers only gemini and rejects unsupported providers cleanly', () => {
    assert.deepEqual(getRegisteredProviders(), ['gemini']);
    assert.throws(
      () => createAiProvider({ provider: 'openai', geminiApiKey: 'test', geminiModel: 'gemini-3.5-flash-lite' }),
      AIConfigurationError
    );
  });

  it('rejects missing/placeholder API keys and never exposes key in toString()', () => {
    for (const badKey of ['', '   ', 'replace-with-your-google-ai-studio-gemini-api-key']) {
      assert.throws(
        () => new GeminiProvider({ apiKey: badKey, model: 'gemini-3.5-flash-lite' }),
        AIConfigurationError
      );
    }

    const fakeClient = { models: { generateContent: async () => ({ text: 'ok' }) } };
    const provider = new GeminiProvider({
      apiKey: 'AQ.SecretNeverShowInLogsOrRepr999',
      model: 'gemini-3.5-flash-lite',
      client: fakeClient,
    });
    assert.equal(provider.toString().includes('AQ.SecretNeverShowInLogsOrRepr999'), false);
  });

  it('formats multi-turn history and system instruction and extracts usage metadata', async () => {
    let capturedPayload = null;
    const fakeClient = {
      models: {
        generateContent: async (payload) => {
          capturedPayload = payload;
          return {
            text: 'Follow-up Gemini reply',
            usageMetadata: {
              promptTokenCount: 14,
              candidatesTokenCount: 9,
              totalTokenCount: 23,
            },
          };
        },
      },
    };

    const provider = new GeminiProvider({
      apiKey: 'valid-test-key',
      model: 'gemini-3.5-flash-lite',
      retryBackoffSeconds: 0,
      client: fakeClient,
      logger: createSilentLogger(),
    });
    const service = new AIService({ provider });

    const result = await service.generateReply('What about refresh tokens?', {
      history: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Explain JWT.' },
        { role: 'assistant', content: 'JWT is a signed token.' },
      ],
      systemInstruction: 'You are ZIVORA.',
    });

    assert.equal(result.text, 'Follow-up Gemini reply');
    assert.equal(result.provider, 'gemini');
    assert.equal(result.model, 'gemini-3.5-flash-lite');
    assert.deepEqual(result.usage, {
      prompt_token_count: 14,
      candidates_token_count: 9,
      total_token_count: 23,
    });
    assert.deepEqual(
      capturedPayload.contents.map((c) => c.role),
      ['user', 'model', 'user']
    );
    assert.equal(capturedPayload.config.systemInstruction, 'You are ZIVORA.\n\nBe concise.');
  });

  it('fails immediately without retries on invalid API key (400/401/403)', async () => {
    for (const status of [400, 401, 403]) {
      let calls = 0;
      const fakeClient = {
        models: {
          generateContent: async () => {
            calls += 1;
            const err = new Error(status === 400 ? 'API_KEY_INVALID: API key not valid' : 'Auth failed');
            err.status = status;
            throw err;
          },
        },
      };
      const provider = new GeminiProvider({
        apiKey: 'AQ.SecretNeverLeakKey123',
        model: 'gemini-3.5-flash-lite',
        maxRetries: 2,
        retryBackoffSeconds: 0,
        client: fakeClient,
        logger: createSilentLogger(),
      });

      await assert.rejects(() => provider.generateReply('Hello'), AIAuthenticationError);
      assert.equal(calls, 1);
    }
  });

  it('performs bounded retries on timeout and 429, recovers on transient 503, and redacts logs', async () => {
    // 1. Timeout -> 3 attempts (1 + 2 retries)
    let timeoutCalls = 0;
    const timeoutProvider = new GeminiProvider({
      apiKey: 'AQ.SecretKeyRedactionCheck',
      model: 'gemini-3.5-flash-lite',
      timeoutSeconds: 0.05,
      maxRetries: 2,
      retryBackoffSeconds: 0,
      client: {
        models: {
          generateContent: async () => {
            timeoutCalls += 1;
            await new Promise((r) => setTimeout(r, 200));
            return { text: 'late' };
          },
        },
      },
      logger: createSilentLogger(),
    });
    await assert.rejects(() => timeoutProvider.generateReply('Hello'), AITimeoutError);
    assert.equal(timeoutCalls, 3);

    // 2. Rate limit 429 + log redaction check
    let rateCalls = 0;
    const logger = createSilentLogger();
    const rateProvider = new GeminiProvider({
      apiKey: 'AQ.SuperSecretApiKeyXYZ',
      model: 'gemini-3.5-flash-lite',
      maxRetries: 2,
      retryBackoffSeconds: 0,
      client: {
        models: {
          generateContent: async () => {
            rateCalls += 1;
            const err = new Error('RESOURCE_EXHAUSTED');
            err.status = 429;
            throw err;
          },
        },
      },
      logger,
    });
    const privatePrompt = 'PRIVATE_USER_CONFIDENTIAL_PROMPT_987';
    await assert.rejects(() => rateProvider.generateReply(privatePrompt), AIRateLimitError);
    assert.equal(rateCalls, 3);
    const allLogs = logger.logs.join('\n');
    assert.equal(allLogs.includes('AQ.SuperSecretApiKeyXYZ'), false);
    assert.equal(allLogs.includes(privatePrompt), false);

    // 3. Transient 503 recovers on 2nd attempt
    let flakyCalls = 0;
    const flakyProvider = new GeminiProvider({
      apiKey: 'valid-key',
      model: 'gemini-3.5-flash-lite',
      maxRetries: 2,
      retryBackoffSeconds: 0,
      client: {
        models: {
          generateContent: async () => {
            flakyCalls += 1;
            if (flakyCalls === 1) {
              const err = new Error('Service Unavailable');
              err.status = 503;
              throw err;
            }
            return { text: 'Recovered from 503' };
          },
        },
      },
      logger: createSilentLogger(),
    });
    const recovered = await flakyProvider.generateReply('Hello');
    assert.equal(recovered.text, 'Recovered from 503');
    assert.equal(flakyCalls, 2);

    // 4. Empty response -> AIResponseError
    const emptyProvider = new GeminiProvider({
      apiKey: 'valid-key',
      model: 'gemini-3.5-flash-lite',
      maxRetries: 2,
      retryBackoffSeconds: 0,
      client: { models: { generateContent: async () => ({ text: '   ' }) } },
      logger: createSilentLogger(),
    });
    await assert.rejects(() => emptyProvider.generateReply('Hello'), AIResponseError);
  });
});
