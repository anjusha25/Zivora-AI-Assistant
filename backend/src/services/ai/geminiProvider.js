/**
 * Google Gemini AI provider using the official `@google/genai` Node.js SDK.
 *
 * Preserves:
 * - Backend-only API key validation (rejects empty/placeholder keys)
 * - Multi-turn conversation history (`user` -> `user`, `assistant` -> `model`, `system` -> `systemInstruction`)
 * - Request timeouts + bounded exponential backoff retries for transient failures
 * - Immediate non-retrying failure on invalid API keys (400 API_KEY_INVALID, 401, 403)
 * - Redacted logging (never logs API keys, private prompts, or replies)
 */

import { GoogleGenAI } from '@google/genai';
import { BaseAIProvider } from './base.js';
import {
  AIAuthenticationError,
  AIConfigurationError,
  AIProviderError,
  AIRateLimitError,
  AIResponseError,
  AITimeoutError,
} from './exceptions.js';

const MAX_ALLOWED_RETRIES = 5;
const PLACEHOLDER_PREFIXES = ['replace-with-', 'your-', 'changeme'];

function isPlaceholderKey(value) {
  const lowered = value.trim().toLowerCase();
  return PLACEHOLDER_PREFIXES.some((prefix) => lowered.startsWith(prefix));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GeminiProvider extends BaseAIProvider {
  providerName = 'gemini';

  constructor({
    apiKey,
    model,
    timeoutSeconds = 30,
    maxRetries = 2,
    retryBackoffSeconds = 1.0,
    client = null,
    logger = console,
  }) {
    super();

    const cleanedKey = (apiKey || '').trim();
    if (!cleanedKey || isPlaceholderKey(cleanedKey)) {
      throw new AIConfigurationError(
        'GEMINI_API_KEY is not configured. Set a valid Google AI Studio key in backend/.env.'
      );
    }

    const cleanedModel = (model || '').trim();
    if (!cleanedModel) {
      throw new AIConfigurationError('GEMINI_MODEL must be a non-empty model name.');
    }

    if (typeof timeoutSeconds !== 'number' || Number.isNaN(timeoutSeconds) || timeoutSeconds <= 0) {
      throw new AIConfigurationError('GEMINI_TIMEOUT_SECONDS must be greater than zero.');
    }

    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > MAX_ALLOWED_RETRIES) {
      throw new AIConfigurationError(
        `GEMINI_MAX_RETRIES must be an integer between 0 and ${MAX_ALLOWED_RETRIES}.`
      );
    }

    if (
      typeof retryBackoffSeconds !== 'number' ||
      Number.isNaN(retryBackoffSeconds) ||
      retryBackoffSeconds < 0
    ) {
      throw new AIConfigurationError('GEMINI_RETRY_BACKOFF_SECONDS cannot be negative.');
    }

    this.#apiKey = cleanedKey;
    this.model = cleanedModel;
    this.timeoutSeconds = timeoutSeconds;
    this.maxRetries = maxRetries;
    this.retryBackoffSeconds = retryBackoffSeconds;
    this._logger = logger;

    if (client) {
      this._client = client;
    } else {
      const timeoutMs = Math.max(1, Math.round(this.timeoutSeconds * 1000));
      this._client = new GoogleGenAI({
        apiKey: this.#apiKey,
        httpOptions: { timeout: timeoutMs },
      });
    }
  }

  #apiKey;

  toString() {
    // Never expose #apiKey in string/debug output.
    return `GeminiProvider(model=${this.model}, timeoutSeconds=${this.timeoutSeconds}, maxRetries=${this.maxRetries})`;
  }

  _buildContentsAndSystem(prompt, history, systemInstruction) {
    const contents = [];
    const systemParts = [];

    if (systemInstruction && systemInstruction.trim()) {
      systemParts.push(systemInstruction.trim());
    }

    for (const msg of history || []) {
      if (msg.role === 'system') {
        systemParts.push(msg.content);
      } else {
        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        });
      }
    }

    contents.push({
      role: 'user',
      parts: [{ text: prompt }],
    });

    return {
      contents,
      systemInstruction: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    };
  }

  _extractUsage(response) {
    const meta = response?.usageMetadata;
    if (!meta || typeof meta !== 'object') {
      return null;
    }
    const usage = {};
    if (typeof meta.promptTokenCount === 'number') {
      usage.prompt_token_count = meta.promptTokenCount;
    }
    if (typeof meta.candidatesTokenCount === 'number') {
      usage.candidates_token_count = meta.candidatesTokenCount;
    }
    if (typeof meta.totalTokenCount === 'number') {
      usage.total_token_count = meta.totalTokenCount;
    }
    return Object.keys(usage).length > 0 ? usage : null;
  }

  _classifyError(err) {
    const statusCode =
      typeof err?.status === 'number'
        ? err.status
        : typeof err?.code === 'number'
          ? err.code
          : null;
    const msgLower = `${err?.name || ''} ${err?.message || ''}`.toLowerCase();

    if (
      err?.name === 'AbortError' ||
      err?.name === 'TimeoutError' ||
      statusCode === 408 ||
      statusCode === 504 ||
      msgLower.includes('timed out') ||
      msgLower.includes('timeout') ||
      msgLower.includes('deadline_exceeded')
    ) {
      return {
        error: new AITimeoutError('Google Gemini request timed out.'),
        retryable: true,
        statusCode,
      };
    }

    if (
      statusCode === 401 ||
      statusCode === 403 ||
      (statusCode === 400 &&
        (msgLower.includes('api_key_invalid') || msgLower.includes('api key')))
    ) {
      return {
        error: new AIAuthenticationError('Google Gemini rejected the configured API key.'),
        retryable: false,
        statusCode,
      };
    }

    if (statusCode === 429 || msgLower.includes('resource_exhausted')) {
      return {
        error: new AIRateLimitError(
          'Google Gemini rate limit or quota exceeded. Please try again shortly.'
        ),
        retryable: true,
        statusCode,
      };
    }

    if (statusCode !== null && statusCode >= 500) {
      return {
        error: new AIResponseError('Google Gemini service is temporarily unavailable.'),
        retryable: true,
        statusCode,
      };
    }

    if (
      msgLower.includes('fetch failed') ||
      msgLower.includes('econnreset') ||
      msgLower.includes('enotfound') ||
      msgLower.includes('etimedout') ||
      msgLower.includes('network')
    ) {
      return {
        error: new AIResponseError('Unable to reach Google Gemini service.'),
        retryable: true,
        statusCode,
      };
    }

    return {
      error: new AIResponseError('Google Gemini could not process the request.'),
      retryable: false,
      statusCode,
    };
  }

  async _invokeWithTimeout(requestPayload) {
    const timeoutMs = Math.max(1, Math.round(this.timeoutSeconds * 1000));
    let timerId;
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        const timeoutErr = new Error('Request timed out');
        timeoutErr.name = 'TimeoutError';
        reject(timeoutErr);
      }, timeoutMs);
    });

    try {
      return await Promise.race([
        this._client.models.generateContent(requestPayload),
        timeoutPromise,
      ]);
    } finally {
      clearTimeout(timerId);
    }
  }

  async generateReply(prompt, { history = [], systemInstruction = null } = {}) {
    const cleanedPrompt = (prompt || '').trim();
    if (!cleanedPrompt) {
      throw new Error('Prompt cannot be empty.');
    }

    const { contents, systemInstruction: combinedSystem } =
      this._buildContentsAndSystem(cleanedPrompt, history, systemInstruction);

    const requestPayload = {
      model: this.model,
      contents,
    };
    if (combinedSystem) {
      requestPayload.config = { systemInstruction: combinedSystem };
    }

    const totalAttempts = this.maxRetries + 1;
    let lastError = null;

    for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
      try {
        const response = await this._invokeWithTimeout(requestPayload);
        const text = typeof response?.text === 'string' ? response.text.trim() : '';
        if (!text) {
          this._logger.warn(
            `Gemini returned empty response text (model=${this.model}, attempt=${attempt + 1}/${totalAttempts})`
          );
          throw new AIResponseError('Google Gemini returned an empty response.');
        }

        return {
          text,
          provider: this.providerName,
          model: this.model,
          usage: this._extractUsage(response),
        };
      } catch (err) {
        if (err instanceof AIResponseError) {
          throw err;
        }

        const classified = this._classifyError(err);
        lastError = classified.error;
        this._logger.warn(
          `Gemini API error (model=${this.model}, status_code=${classified.statusCode}, error_code=${lastError.code}, attempt=${attempt + 1}/${totalAttempts})`
        );

        if (!classified.retryable || attempt >= totalAttempts - 1) {
          throw lastError;
        }

        if (this.retryBackoffSeconds > 0) {
          const delayMs = this.retryBackoffSeconds * 1000 * 2 ** attempt;
          await sleep(delayMs);
        }
      }
    }

    throw lastError || new AIProviderError();
  }
}
