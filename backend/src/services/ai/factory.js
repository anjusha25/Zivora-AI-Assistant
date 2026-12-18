/**
 * Modular AI provider registry and factory (Google Gemini only).
 */

import { AIConfigurationError } from './exceptions.js';
import { GeminiProvider } from './geminiProvider.js';

export function getRegisteredProviders() {
  return ['gemini'];
}

export function createAiProvider(aiConfig, providerName = null) {
  const selected = providerName !== null ? providerName : aiConfig.provider || 'gemini';
  const normalized = String(selected || '').trim().toLowerCase();

  if (normalized !== 'gemini') {
    throw new AIConfigurationError(
      `Unsupported AI provider '${selected}'. Supported providers: ${getRegisteredProviders().join(', ')}.`
    );
  }

  return new GeminiProvider({
    apiKey: aiConfig.geminiApiKey,
    model: aiConfig.geminiModel,
    timeoutSeconds: aiConfig.timeoutSeconds,
    maxRetries: aiConfig.maxRetries,
    retryBackoffSeconds: aiConfig.retryBackoffSeconds,
  });
}
