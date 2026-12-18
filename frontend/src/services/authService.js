/**
 * Authentication API service communicating exclusively with Django REST endpoints.
 */

import { apiRequest } from './apiClient.js';
import { clearTokens, getRefreshToken, setTokens } from './tokenStorage.js';

export async function registerUser({
  username,
  email,
  firstName = '',
  lastName = '',
  password,
  passwordConfirm,
}) {
  return apiRequest('/accounts/register/', {
    method: 'POST',
    auth: false,
    body: {
      username: username.trim(),
      email: email.trim(),
      first_name: firstName.trim(),
      last_name: lastName.trim(),
      password,
      password_confirm: passwordConfirm,
    },
  });
}

export async function loginUser({ username, password }) {
  const data = await apiRequest('/accounts/login/', {
    method: 'POST',
    auth: false,
    body: {
      username: username.trim(),
      password,
    },
  });

  setTokens({
    access: data.access,
    refresh: data.refresh,
  });

  return data;
}

export async function fetchCurrentUser() {
  return apiRequest('/accounts/me/', {
    method: 'GET',
    auth: true,
  });
}

export async function logoutUser() {
  const refresh = getRefreshToken();
  try {
    if (refresh) {
      await apiRequest('/accounts/logout/', {
        method: 'POST',
        auth: true,
        body: { refresh },
      });
    }
  } catch {
    // Always clear local session even if token was already expired/blacklisted
  } finally {
    clearTokens();
  }
}
