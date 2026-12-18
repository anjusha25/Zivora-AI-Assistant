/**
 * Shared AI message contract and abstract provider base class.
 * Extensible for future providers while keeping Google Gemini as the sole
 * implemented provider.
 */

export const VALID_MESSAGE_ROLES = new Set(['user', 'assistant', 'system']);

export function normalizeChatMessage(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error("Each history entry must be an object with 'role' and 'content'.");
  }
  const role = String(raw.role || '').trim().toLowerCase();
  if (!VALID_MESSAGE_ROLES.has(role)) {
    throw new Error(
      `Invalid message role '${raw.role}'. Expected one of: assistant, system, user.`
    );
  }
  const content = String(raw.content || '').trim();
  if (!content) {
    throw new Error('Message content cannot be empty.');
  }
  return Object.freeze({ role, content });
}

export class BaseAIProvider {
  providerName = '';

  async generateReply(_prompt, _options = {}) {
    throw new Error('generateReply() must be implemented by subclasses.');
  }
}
