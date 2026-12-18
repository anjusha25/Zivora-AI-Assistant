/**
 * Token storage helper for ZIVORA frontend.
 *
 * Keeps access token in memory (backed by sessionStorage for same-tab reloads)
 * and stores refresh token in sessionStorage only so tokens are cleared when
 * the browser tab/session ends. Never logs token values.
 */

const ACCESS_TOKEN_KEY = 'zivora_access_token';
const REFRESH_TOKEN_KEY = 'zivora_refresh_token';

let inMemoryAccessToken = null;

function safeGetSessionItem(key) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(key);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  return null;
}

function safeSetSessionItem(key, value) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function safeRemoveSessionItem(key) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getAccessToken() {
  if (inMemoryAccessToken) {
    return inMemoryAccessToken;
  }
  const stored = safeGetSessionItem(ACCESS_TOKEN_KEY);
  if (stored) {
    inMemoryAccessToken = stored;
  }
  return inMemoryAccessToken;
}

export function getRefreshToken() {
  return safeGetSessionItem(REFRESH_TOKEN_KEY);
}

export function setTokens({ access, refresh }) {
  if (typeof access === 'string' && access.trim()) {
    inMemoryAccessToken = access;
    safeSetSessionItem(ACCESS_TOKEN_KEY, access);
  }
  if (typeof refresh === 'string' && refresh.trim()) {
    safeSetSessionItem(REFRESH_TOKEN_KEY, refresh);
  }
}

export function clearTokens() {
  inMemoryAccessToken = null;
  safeRemoveSessionItem(ACCESS_TOKEN_KEY);
  safeRemoveSessionItem(REFRESH_TOKEN_KEY);
}

export function hasStoredSession() {
  return Boolean(getAccessToken() || getRefreshToken());
}
