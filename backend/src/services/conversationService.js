/**
 * Persistent Conversation & Message service backed by MongoDB
 * (`conversations` and `messages` collections).
 *
 * Guarantees:
 * - Strict user ownership isolation (`user_id`, returning 404 on foreign or invalid IDs)
 * - Deterministic chronological message ordering (`created_at ASC, sequence ASC, id ASC`)
 * - Atomic monotonic per-conversation `sequence` assignment via MongoDB `$inc`
 * - Canonical RFC 4122 hyphenated UUIDs in storage and API responses
 * - Cascade deletion of all messages when deleting a conversation
 */

import { COLLECTIONS } from '../config/database.js';
import { generateUuid, normalizeUuid, toApiUuid } from '../utils/uuid.js';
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

export function serializeMessage(doc) {
  return {
    id: toApiUuid(doc.id || doc._id),
    conversation_id: toApiUuid(doc.conversation_id),
    role: doc.role,
    content: doc.content,
    provider: doc.provider || '',
    model_name: doc.model_name || '',
    created_at: formatIsoTimestamp(doc.created_at),
  };
}

export function serializeConversationSummary(doc, messageCount = 0) {
  return {
    id: toApiUuid(doc.id || doc._id),
    title: doc.title,
    message_count: Number(messageCount || 0),
    created_at: formatIsoTimestamp(doc.created_at),
    updated_at: formatIsoTimestamp(doc.updated_at),
  };
}

export function serializeConversationBasic(doc) {
  return {
    id: toApiUuid(doc.id || doc._id),
    title: doc.title,
    created_at: formatIsoTimestamp(doc.created_at),
    updated_at: formatIsoTimestamp(doc.updated_at),
  };
}

export function createConversationService({ database, aiService }) {
  async function getOwnedConversationOr404(userId, conversationId) {
    const normalizedId = normalizeUuid(conversationId);
    if (!normalizedId) {
      throw notFoundError();
    }
    const conversations = await database.getCollection(COLLECTIONS.conversations);
    const conv = await conversations.findOne({
      _id: normalizedId,
      user_id: Number(userId),
    });
    if (!conv) {
      throw notFoundError();
    }
    return conv;
  }

  async function listConversations(
    userId,
    { page = 1, pageSize = DEFAULT_PAGE_SIZE, baseUrl = '' } = {}
  ) {
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    const safeSize =
      Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100
        ? pageSize
        : DEFAULT_PAGE_SIZE;
    const offset = (safePage - 1) * safeSize;
    const ownerId = Number(userId);

    const conversations = await database.getCollection(COLLECTIONS.conversations);
    const messages = await database.getCollection(COLLECTIONS.messages);

    const total = await conversations.countDocuments({ user_id: ownerId });
    const docs = await conversations
      .find({ user_id: ownerId })
      .sort({ updated_at: -1, created_at: -1 })
      .skip(offset)
      .limit(safeSize)
      .toArray();

    const convIds = docs.map((d) => d.id || d._id);
    const countMap = new Map();
    if (convIds.length > 0) {
      const counts = await messages
        .aggregate([
          { $match: { conversation_id: { $in: convIds } } },
          { $group: { _id: '$conversation_id', count: { $sum: 1 } } },
        ])
        .toArray();
      for (const entry of counts) {
        countMap.set(entry._id, entry.count);
      }
    }

    const hasNext = offset + docs.length < total;
    const hasPrev = safePage > 1;

    return {
      count: total,
      next: hasNext && baseUrl ? `${baseUrl}?page=${safePage + 1}` : null,
      previous: hasPrev && baseUrl ? `${baseUrl}?page=${safePage - 1}` : null,
      results: docs.map((d) =>
        serializeConversationSummary(d, countMap.get(d.id || d._id) || 0)
      ),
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
    const now = new Date();
    const convDoc = {
      _id: apiId,
      id: apiId,
      user_id: Number(userId),
      title: cleanedTitle,
      message_seq: 0,
      created_at: now,
      updated_at: now,
    };

    const conversations = await database.getCollection(COLLECTIONS.conversations);
    await conversations.insertOne(convDoc);

    return serializeConversationBasic(convDoc);
  }

  async function getConversationDetail(userId, conversationId) {
    const conv = await getOwnedConversationOr404(userId, conversationId);
    const messages = await database.getCollection(COLLECTIONS.messages);
    const messageDocs = await messages
      .find({ conversation_id: conv.id || conv._id })
      .sort({ created_at: 1, sequence: 1, id: 1 })
      .toArray();

    return {
      ...serializeConversationBasic(conv),
      messages: messageDocs.map(serializeMessage),
    };
  }

  async function renameConversation(userId, conversationId, { title }) {
    const conv = await getOwnedConversationOr404(userId, conversationId);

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
    const conversations = await database.getCollection(COLLECTIONS.conversations);
    await conversations.updateOne(
      { _id: conv._id, user_id: Number(userId) },
      { $set: { title: cleaned, updated_at: now } }
    );

    return {
      id: toApiUuid(conv.id || conv._id),
      title: cleaned,
      created_at: formatIsoTimestamp(conv.created_at),
      updated_at: formatIsoTimestamp(now),
    };
  }

  async function deleteConversation(userId, conversationId) {
    const conv = await getOwnedConversationOr404(userId, conversationId);
    const convId = conv.id || conv._id;
    const messages = await database.getCollection(COLLECTIONS.messages);
    const conversations = await database.getCollection(COLLECTIONS.conversations);

    await messages.deleteMany({ conversation_id: convId });
    await conversations.deleteOne({ _id: convId, user_id: Number(userId) });
  }

  async function listMessages(userId, conversationId) {
    const conv = await getOwnedConversationOr404(userId, conversationId);
    const messages = await database.getCollection(COLLECTIONS.messages);
    const docs = await messages
      .find({ conversation_id: conv.id || conv._id })
      .sort({ created_at: 1, sequence: 1, id: 1 })
      .toArray();
    return docs.map(serializeMessage);
  }

  async function appendMessageToOwnedConversation(
    convDoc,
    { role, content, provider = '', model_name = '' }
  ) {
    const cleanedContent = String(content || '').trim();
    if (!cleanedContent) {
      throw validationError({ content: ['This field may not be blank.'] });
    }

    const convId = convDoc.id || convDoc._id;
    const now = new Date();
    const nextTitle =
      role === 'user' && convDoc.title === DEFAULT_CONVERSATION_TITLE
        ? deriveTitleFromText(cleanedContent)
        : convDoc.title;

    const conversations = await database.getCollection(COLLECTIONS.conversations);
    const updateResult = await conversations.findOneAndUpdate(
      { _id: convId, user_id: Number(convDoc.user_id) },
      {
        $inc: { message_seq: 1 },
        $set: {
          title: nextTitle,
          updated_at: now,
        },
      },
      { returnDocument: 'after' }
    );

    const updatedConv = updateResult?.value ?? updateResult;
    if (!updatedConv) {
      throw notFoundError();
    }

    const nextSequence = Number(updatedConv.message_seq);
    const msgApiId = generateUuid();
    const cleanedProvider = String(provider || '').trim().slice(0, 32);
    const cleanedModel = String(model_name || '').trim().slice(0, 100);

    const messageDoc = {
      _id: msgApiId,
      id: msgApiId,
      conversation_id: convId,
      sequence: nextSequence,
      role,
      content: cleanedContent,
      provider: cleanedProvider,
      model_name: cleanedModel,
      created_at: now,
    };

    const messages = await database.getCollection(COLLECTIONS.messages);
    await messages.insertOne(messageDoc);

    convDoc.title = nextTitle;
    convDoc.updated_at = now;
    convDoc.message_seq = nextSequence;

    return serializeMessage(messageDoc);
  }

  async function createMessage(userId, conversationId, payload) {
    const conv = await getOwnedConversationOr404(userId, conversationId);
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

    return appendMessageToOwnedConversation(conv, {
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

    let convDoc;
    if (conversationId) {
      convDoc = await getOwnedConversationOr404(userId, conversationId);
    } else {
      const created = await createConversation(userId, {
        title: deriveTitleFromText(cleanedPrompt),
      });
      convDoc = {
        _id: created.id,
        id: created.id,
        user_id: Number(userId),
        title: created.title,
        message_seq: 0,
        created_at: new Date(created.created_at),
        updated_at: new Date(created.updated_at),
      };
    }

    const messages = await database.getCollection(COLLECTIONS.messages);
    const priorDocs = await messages
      .find({ conversation_id: convDoc.id || convDoc._id })
      .sort({ created_at: 1, sequence: 1, id: 1 })
      .toArray();
    const history = priorDocs.map((m) => ({ role: m.role, content: m.content }));

    const userMessage = await appendMessageToOwnedConversation(convDoc, {
      role: 'user',
      content: cleanedPrompt,
    });

    const aiResult = await aiService.generateReply(cleanedPrompt, {
      history,
      systemInstruction: systemInstruction ? systemInstruction.trim() : null,
    });

    const assistantMessage = await appendMessageToOwnedConversation(convDoc, {
      role: 'assistant',
      content: aiResult.text,
      provider: aiResult.provider,
      model_name: aiResult.model,
    });

    return {
      conversation: serializeConversationBasic(convDoc),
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
