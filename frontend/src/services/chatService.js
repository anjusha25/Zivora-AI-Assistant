/**
 * Conversation and Gemini chat API service communicating exclusively with Django REST APIs.
 *
 * React never talks directly to MySQL or Google Gemini.
 */

import { apiRequest } from './apiClient.js';

export async function listConversations() {
  const data = await apiRequest('/conversations/', {
    method: 'GET',
    auth: true,
  });
  if (Array.isArray(data)) {
    return data;
  }
  return Array.isArray(data?.results) ? data.results : [];
}

export async function createConversation(title = '') {
  const body = title && title.trim() ? { title: title.trim() } : {};
  return apiRequest('/conversations/', {
    method: 'POST',
    auth: true,
    body,
  });
}

export async function getConversation(conversationId) {
  return apiRequest(`/conversations/${encodeURIComponent(conversationId)}/`, {
    method: 'GET',
    auth: true,
  });
}

export async function renameConversation(conversationId, title) {
  return apiRequest(`/conversations/${encodeURIComponent(conversationId)}/`, {
    method: 'PATCH',
    auth: true,
    body: { title: title.trim() },
  });
}

export async function deleteConversation(conversationId) {
  return apiRequest(`/conversations/${encodeURIComponent(conversationId)}/`, {
    method: 'DELETE',
    auth: true,
  });
}

export async function sendChatMessage({ prompt, conversationId = null }) {
  const path = conversationId
    ? `/conversations/${encodeURIComponent(conversationId)}/send/`
    : '/conversations/send/';

  return apiRequest(path, {
    method: 'POST',
    auth: true,
    body: {
      prompt: prompt.trim(),
    },
  });
}
