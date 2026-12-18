/**
 * Reusable validation helpers matching Django REST Framework's error detail format.
 */

export class HttpError extends Error {
  constructor(status, message, code = 'api_error', details = null, retryAfter = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export function validationError(details, message = 'Invalid request data.') {
  return new HttpError(400, message, 'validation_error', details);
}

export function authError(message = 'Authentication credentials were not provided.') {
  return new HttpError(401, message, 'authentication_error');
}

export function notFoundError(message = 'Resource not found.') {
  return new HttpError(404, message, 'not_found');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[\w.@+-]{1,150}$/;

export function isValidEmail(value) {
  return typeof value === 'string' && value.trim().length <= 254 && EMAIL_RE.test(value.trim());
}

export function isValidUsername(value) {
  return typeof value === 'string' && USERNAME_RE.test(value.trim());
}

export function formatIsoTimestamp(value) {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}
