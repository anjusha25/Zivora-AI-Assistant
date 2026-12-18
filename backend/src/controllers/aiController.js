/**
 * Direct AI generation controller (`/api/ai/generate/`).
 */

import { VALID_MESSAGE_ROLES } from '../services/ai/base.js';
import { validationError } from '../utils/validation.js';

export function createAiController({ aiService }) {
  return {
    async generate(req, res, next) {
      try {
        const body = req.body || {};
        const errors = {};

        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt) {
          errors.prompt = ['This field may not be blank.'];
        } else if (prompt.length > 16_000) {
          errors.prompt = ['Ensure this field has no more than 16000 characters.'];
        }

        const historyInput = body.history === undefined ? [] : body.history;
        const validatedHistory = [];
        if (!Array.isArray(historyInput)) {
          errors.history = ['Expected a list of items.'];
        } else if (historyInput.length > 50) {
          errors.history = ['Ensure this field has no more than 50 elements.'];
        } else {
          const historyErrors = [];
          for (const item of historyInput) {
            const itemErr = {};
            const role = typeof item?.role === 'string' ? item.role.trim().toLowerCase() : '';
            const content = typeof item?.content === 'string' ? item.content.trim() : '';
            if (!VALID_MESSAGE_ROLES.has(role)) {
              itemErr.role = ['Invalid choice.'];
            }
            if (!content) {
              itemErr.content = ['This field may not be blank.'];
            } else if (content.length > 16_000) {
              itemErr.content = ['Ensure this field has no more than 16000 characters.'];
            }
            if (Object.keys(itemErr).length > 0) {
              historyErrors.push(itemErr);
            } else {
              validatedHistory.push({ role, content });
            }
          }
          if (historyErrors.length > 0) {
            errors.history = historyErrors;
          }
        }

        let systemInstruction = null;
        if (body.system_instruction !== undefined && body.system_instruction !== null) {
          if (typeof body.system_instruction !== 'string') {
            errors.system_instruction = ['Must be a valid string.'];
          } else if (body.system_instruction.trim().length > 4000) {
            errors.system_instruction = ['Ensure this field has no more than 4000 characters.'];
          } else {
            systemInstruction = body.system_instruction.trim() || null;
          }
        }

        if (Object.keys(errors).length > 0) {
          throw validationError(errors);
        }

        const result = await aiService.generateReply(prompt, {
          history: validatedHistory,
          systemInstruction,
        });

        res.status(200).json({
          reply: result.text,
          provider: result.provider,
          model: result.model,
          usage: result.usage,
        });
      } catch (err) {
        next(err);
      }
    },
  };
}
