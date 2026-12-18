/**
 * Application-level AI service facade orchestrating prompt validation and dispatch.
 */

import { normalizeChatMessage } from './base.js';
import { createAiProvider } from './factory.js';

export class AIService {
  constructor({ aiConfig = null, provider = null } = {}) {
    this._aiConfig = aiConfig;
    this._provider = provider;
  }

  _getProvider() {
    if (this._provider) {
      return this._provider;
    }
    return createAiProvider(this._aiConfig);
  }

  async generateReply(prompt, { history = [], systemInstruction = null } = {}) {
    const cleanedPrompt = String(prompt || '').trim();
    if (!cleanedPrompt) {
      throw new Error('Prompt cannot be empty.');
    }

    const normalizedHistory = (history || []).map((item) => normalizeChatMessage(item));
    const provider = this._getProvider();
    return provider.generateReply(cleanedPrompt, {
      history: normalizedHistory,
      systemInstruction,
    });
  }
}
