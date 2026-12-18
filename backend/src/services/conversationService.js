/**
 * Persistent Conversation & Message service operating directly against
 * Django-compatible MySQL 8.0 tables (`conversations_conversation` and
 * `conversations_message`).
 *
 * Guarantees:
 * - Strict user ownership isolation (`user_id = ?`, returning 404 on foreign IDs)
 * - Deterministic chronological message ordering (`created_at ASC, sequence ASC, id ASC`)
 * - Atomic monotonic per-conversation `sequence` assignment using InnoDB row locking
 * - Canonical hyphenated UUID API responses <-> MySQL CHAR(32) storage
 */

import { generateUuid, toApiUuid, toDbUuid } from '../utils/uuid.js';
import {
  formatIsoTimestamp,
  notFoundError,
  validationError,
} from '../utils/validation.js';
import { VALID_MESSAGE_ROLES } from './ai/base.js';

export const DEFAULT_CONVERSATION_TITLE = 'New Conversation';
const DEFAULT_PAGE_SIZE = 20;

export function deriveTitleFromText(text, maxLength = 60) {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return DEFAULT_CONVERSATION_TITLE;
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

export function serializeMessage(row) {
  return {
    id: toApiUuid(row.id),
    conversation_id: toApiUuid(row.conversation_id),
    role: row.role,
    content: row.content,
    provider: row.provider || '',
    model_name: row.model_name || '',
    created_at: formatIsoTimestamp(row.created_at),
  };
}

export function serializeConversationSummary(row) {
  return {
    id: toApiUuid(row.id),
    title: row.title,
    message_count: Number(row.message_count || 0),
    created_at: formatIsoTimestamp(row.created_at),
    updated_at: formatIsoTimestamp(row.updated_at),
  };
}

export function serializeConversationBasic(row) {
  return {
    id: toApiUuid(row.id),
    title: row.title,
    created_at: formatIsoTimestamp(row.created_at),
    updated_at: formatIsoTimestamp(row.updated_at),
  };
}

export function createConversationService({ pool, aiService }) {
  async function getOwnedConversationRowOr404(userId, conversationId, conn = pool) {
    const dbId = toDbUuid(conversationId);
    if (!dbId) {
      throw notFoundError();
    }
    const [rows] = await conn.query(
      `SELECT id, user_id, title, created_at, updated_at
         FROM conversations_conversation
        WHERE id = ? AND user_id = ?
        LIMIT 1`,
      [dbId, userId]
    );
    if (rows.length === 0) {
      throw notFoundError();
    }
    return rows[0];
  }

  async function listConversations(userId, { page = 1, pageSize = DEFAULT_PAGE_SIZE, baseUrl = '' } = {}) {
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    const safeSize = Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100 ? pageSize : DEFAULT_PAGE_SIZE;
    const offset = (safePage - 1) * safeSize;

    const [countRows] = await pool.query(
      'SELECT COUNT(*) AS total FROM conversations_conversation WHERE user_id = ?',
      [userId]
    );
    const total = Number(countRows[0]?.total || 0);

    const [rows] = await pool.query(
      `SELECT c.id, c.title, c.created_at, c.updated_at, COUNT(m.id) AS message_count
         FROM conversations_conversation c
         LEFT JOIN conversations_message m ON m.conversation_id = c.id
        WHERE c.user_id = ?
        GROUP BY c.id, c.title, c.created_at, c.updated_at
        ORDER BY c.updated_at DESC, c.created_at DESC
        LIMIT ? OFFSET ?`,
      [userId, safeSize, offset]
    );

    const hasNext = offset + rows.length < total;
    const hasPrev = safePage > 1;

    return {
      count: total,
      next: hasNext && baseUrl ? `${baseUrl}?page=${safePage + 1}` : null,
      previous: hasPrev && baseUrl ? `${baseUrl}?page=${safePage - 1}` : null,
      results: rows.map(serializeConversationSummary),
    };
  }

  async function createConversation(userId, { title } = {}) {
    let cleanedTitle = DEFAULT_CONVERSATION_TITLE;
    if (title !== undefined && title !== null) {
      if (typeof title !== 'string') {
        throw validationError({ title: ['Must be a valid string.'] });
      }
      const trimmed = title.trim();
      if (trimmed.length > 255) {
        throw validationError({
          title: ['Ensure this field has no more than 255 characters.'],
        });
      }
      cleanedTitle = trimmed || DEFAULT_CONVERSATION_TITLE;
    }

    const apiId = generateUuid();
    const dbId = toDbUuid(apiId);
    const now = new Date();

    await pool.query(
      `INSERT INTO conversations_conversation (id, title, created_at, updated_at, user_id)
       VALUES (?, ?, ?, ?, ?)`,
      [dbId, cleanedTitle, now, now, userId]
    );

    return {
      id: apiId,
      title: cleanedTitle,
      created_at: formatIsoTimestamp(now),
      updated_at: formatIsoTimestamp(now),
    };
  }

  async function getConversationDetail(userId, conversationId) {
    const conv = await getOwnedConversationRowOr404(userId, conversationId);
    const [messageRows] = await pool.query(
      `SELECT id, conversation_id, sequence, role, content, provider, model_name, created_at
         FROM conversations_message
        WHERE conversation_id = ?
        ORDER BY created_at ASC, sequence ASC, id ASC`,
      [conv.id]
    );

    return {
      ...serializeConversationBasic(conv),
      messages: messageRows.map(serializeMessage),
    };
  }

  async function renameConversation(userId, conversationId, { title }) {
    const conv = await getOwnedConversationRowOr404(userId, conversationId);

    if (typeof title !== 'string' || !title.trim()) {
      throw validationError({ title: ['This field may not be blank.'] });
    }
    const cleaned = title.trim();
    if (cleaned.length > 255) {
      throw validationError({
        title: ['Ensure this field has no more than 255 characters.'],
      });
    }

    const now = new Date();
    await pool.query(
      'UPDATE conversations_conversation SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      [cleaned, now, conv.id, userId]
    );

    return {
      id: toApiUuid(conv.id),
      title: cleaned,
      created_at: formatIsoTimestamp(conv.created_at),
      updated_at: formatIsoTimestamp(now),
    };
  }

  async function deleteConversation(userId, conversationId) {
    const conv = await getOwnedConversationRowOr404(userId, conversationId);
    // Explicitly delete messages before conversation in case FK cascade differs
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('DELETE FROM conversations_message WHERE conversation_id = ?', [
        conv.id,
      ]);
      await conn.query(
        'DELETE FROM conversations_conversation WHERE id = ? AND user_id = ?',
        [conv.id, userId]
      );
      await conn.commit();
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        // ignore
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async function listMessages(userId, conversationId) {
    const conv = await getOwnedConversationRowOr404(userId, conversationId);
    const [rows] = await pool.query(
      `SELECT id, conversation_id, sequence, role, content, provider, model_name, created_at
         FROM conversations_message
        WHERE conversation_id = ?
        ORDER BY created_at ASC, sequence ASC, id ASC`,
      [conv.id]
    );
    return rows.map(serializeMessage);
  }

  async function appendMessageToOwnedRow(
    convRow,
    { role, content, provider = '', model_name = '' }
  ) {
    const cleanedContent = String(content || '').trim();
    if (!cleanedContent) {
      throw validationError({ content: ['This field may not be blank.'] });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // Lock conversation row to guarantee strictly monotonic sequence numbers
      await conn.query(
        'SELECT id FROM conversations_conversation WHERE id = ? FOR UPDATE',
        [convRow.id]
      );

      const [seqRows] = await conn.query(
        'SELECT COALESCE(MAX(sequence), 0) AS max_seq FROM conversations_message WHERE conversation_id = ?',
        [convRow.id]
      );
      const nextSequence = Number(seqRows[0]?.max_seq || 0) + 1;

      const msgApiId = generateUuid();
      const msgDbId = toDbUuid(msgApiId);
      const now = new Date();
      const cleanedProvider = String(provider || '').trim().slice(0, 32);
      const cleanedModel = String(model_name || '').trim().slice(0, 100);

      await conn.query(
        `INSERT INTO conversations_message
           (id, role, content, provider, model_name, created_at, conversation_id, sequence)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          msgDbId,
          role,
          cleanedContent,
          cleanedProvider,
          cleanedModel,
          now,
          convRow.id,
          nextSequence,
        ]
      );

      let nextTitle = convRow.title;
      if (role === 'user' && convRow.title === DEFAULT_CONVERSATION_TITLE) {
        nextTitle = deriveTitleFromText(cleanedContent);
        await conn.query(
          'UPDATE conversations_conversation SET title = ?, updated_at = ? WHERE id = ?',
          [nextTitle, now, convRow.id]
        );
      } else {
        await conn.query(
          'UPDATE conversations_conversation SET updated_at = ? WHERE id = ?',
          [now, convRow.id]
        );
      }

      await conn.commit();

      convRow.title = nextTitle;
      convRow.updated_at = now;

      return {
        id: msgApiId,
        conversation_id: toApiUuid(convRow.id),
        role,
        content: cleanedContent,
        provider: cleanedProvider,
        model_name: cleanedModel,
        created_at: formatIsoTimestamp(now),
      };
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        // ignore
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async function createMessage(userId, conversationId, payload) {
    const conv = await getOwnedConversationRowOr404(userId, conversationId);
    const errors = {};

    const role = typeof payload?.role === 'string' ? payload.role.trim().toLowerCase() : '';
    if (!VALID_MESSAGE_ROLES.has(role)) {
      errors.role = ['Select a valid choice: user, assistant, or system.'];
    }

    const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
    if (!content) {
      errors.content = ['This field may not be blank.'];
    } else if (content.length > 32_000) {
      errors.content = ['Ensure this field has no more than 32000 characters.'];
    }

    if (Object.keys(errors).length > 0) {
      throw validationError(errors);
    }

    return appendMessageToOwnedRow(conv, {
      role,
      content,
      provider: payload?.provider || '',
      model_name: payload?.model_name || '',
    });
  }

  async function sendMessageAndGetReply(
    userId,
    { prompt, conversationId = null, systemInstruction = null }
  ) {
    const errors = {};
    const cleanedPrompt = typeof prompt === 'string' ? prompt.trim() : '';
    if (!cleanedPrompt) {
      errors.prompt = ['This field may not be blank.'];
    } else if (cleanedPrompt.length > 16_000) {
      errors.prompt = ['Ensure this field has no more than 16000 characters.'];
    }

    if (
      systemInstruction !== undefined &&
      systemInstruction !== null &&
      typeof systemInstruction !== 'string'
    ) {
      errors.system_instruction = ['Must be a valid string.'];
    } else if (typeof systemInstruction === 'string' && systemInstruction.trim().length > 4000) {
      errors.system_instruction = ['Ensure this field has no more than 4000 characters.'];
    }

    if (Object.keys(errors).length > 0) {
      throw validationError(errors);
    }

    let convRow;
    if (conversationId) {
      convRow = await getOwnedConversationRowOr404(userId, conversationId);
    } else {
      const created = await createConversation(userId, {
        title: deriveTitleFromText(cleanedPrompt),
      });
      convRow = {
        id: toDbUuid(created.id),
        user_id: userId,
        title: created.title,
        created_at: new Date(created.created_at),
        updated_at: new Date(created.updated_at),
      };
    }

    const [priorRows] = await pool.query(
      `SELECT role, content
         FROM conversations_message
        WHERE conversation_id = ?
        ORDER BY created_at ASC, sequence ASC, id ASC`,
      [convRow.id]
    );
    const history = priorRows.map((r) => ({ role: r.role, content: r.content }));

    const userMessage = await appendMessageToOwnedRow(convRow, {
      role: 'user',
      content: cleanedPrompt,
    });

    const aiResult = await aiService.generateReply(cleanedPrompt, {
      history,
      systemInstruction: systemInstruction ? systemInstruction.trim() : null,
    });

    const assistantMessage = await appendMessageToOwnedRow(convRow, {
      role: 'assistant',
      content: aiResult.text,
      provider: aiResult.provider,
      model_name: aiResult.model,
    });

    return {
      conversation: serializeConversationBasic(convRow),
      user_message: userMessage,
      assistant_message: assistantMessage,
    };
  }

  return {
    listConversations,
    createConversation,
    getConversationDetail,
    renameConversation,
    deleteConversation,
    listMessages,
    createMessage,
    sendMessageAndGetReply,
  };
}
