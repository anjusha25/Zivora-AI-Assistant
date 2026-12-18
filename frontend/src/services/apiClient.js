/**
 * Centralized HTTP client for all ZIVORA frontend -> Django REST API requests.
 *
 * Features:
 * - Reads base URL from VITE_API_BASE_URL (defaulting to '/api' via Vite proxy).
 * - Attaches JWT Bearer tokens on authenticated endpoints.
 * - Single-flight automatic refresh on 401 responses with refresh-token rotation.
 * - Normalizes backend error envelopes into user-friendly ApiError instances.
 * - Never exposes tokens, passwords, or backend secrets in logs.
 */

import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setTokens,
} from './tokenStorage.js';

const DEFAULT_API_BASE = '/api';

let refreshPromise = null;
let authExpiredHandler = null;

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'api_error', details = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export function getApiBaseUrl() {
  const envBase =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL.trim()
      : '';
  const base = envBase || DEFAULT_API_BASE;
  return base.replace(/\/+$/, '');
}

export function setAuthExpiredHandler(handler) {
  authExpiredHandler = typeof handler === 'function' ? handler : null;
}

function buildUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

async function parseJsonSafe(response) {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function formatDetailsMessage(details) {
  if (!details || typeof details !== 'object') {
    return null;
  }
  for (const [field, value] of Object.entries(details)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === 'string' && first.trim()) {
      if (field === 'non_field_errors' || field === 'detail') {
        return first;
      }
      const label = field.replace(/_/g, ' ');
      return `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${first}`;
    }
  }
  return null;
}

function buildApiError(status, data) {
  const code = (data && typeof data.code === 'string' && data.code) || 'api_error';
  const details = data && data.details ? data.details : null;
  const retryAfter =
    data && typeof data.retry_after === 'number' ? data.retry_after : null;

  let message =
    formatDetailsMessage(details) ||
    (data && typeof data.error === 'string' && data.error) ||
    (data && typeof data.detail === 'string' && data.detail) ||
    null;

  if (!message) {
    if (status === 401) {
      message = 'Your session has expired. Please sign in again.';
    } else if (status === 403) {
      message = 'You do not have permission to perform this action.';
    } else if (status === 404) {
      message = 'The requested conversation or resource could not be found.';
    } else if (status === 429) {
      message = 'Too many requests. Please wait a moment and try again.';
    } else if (status >= 500) {
      message = 'The ZIVORA server encountered an error. Please try again shortly.';
    } else {
      message = 'Request could not be completed. Please try again.';
    }
  }

  return new ApiError(message, { status, code, details, retryAfter });
}

async function performTokenRefresh() {
  const refresh = getRefreshToken();
  if (!refresh) {
    return false;
  }

  try {
    const response = await fetch(buildUrl('/accounts/token/refresh/'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ refresh }),
    });

    if (!response.ok) {
      return false;
    }

    const data = await parseJsonSafe(response);
    if (!data || !data.access) {
      return false;
    }

    setTokens({
      access: data.access,
      refresh: data.refresh || refresh,
    });
    return true;
  } catch {
    return false;
  }
}

export async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = performTokenRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function apiRequest(
  path,
  { method = 'GET', body = undefined, auth = true, signal = undefined } = {}
) {
  const execute = async () => {
    const headers = {
      Accept: 'application/json',
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (auth) {
      const accessToken = getAccessToken();
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
    }

    try {
      return await fetch(buildUrl(path), {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiError(
        'Unable to reach the ZIVORA backend server. Check that Django is running and try again.',
        { status: 0, code: 'network_error' }
      );
    }
  };

  let response = await execute();

  if (response.status === 401 && auth && getRefreshToken()) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      response = await execute();
    } else {
      clearTokens();
      if (authExpiredHandler) {
        authExpiredHandler();
      }
      const data = await parseJsonSafe(response);
      throw buildApiError(401, data);
    }
  } else if (response.status === 401 && auth) {
    clearTokens();
    if (authExpiredHandler) {
      authExpiredHandler();
    }
  }

  if (response.status === 204) {
    return null;
  }

  const data = await parseJsonSafe(response);

  if (!response.ok) {
    throw buildApiError(response.status, data);
  }

  return data;
}
