/**
 * Consistent, safe JSON error middleware matching ZIVORA's DRF exception handler.
 * Never exposes stack traces, SQL queries, passwords, prompts, or API keys.
 */

import { AIProviderError } from '../services/ai/exceptions.js';
import { HttpError } from '../utils/validation.js';

export function notFoundMiddleware(req, res) {
  res.status(404).json({
    error: 'Resource not found.',
    code: 'not_found',
  });
}

export function errorHandlerMiddleware(err, req, res, _next) {
  // Handle malformed JSON request bodies from express.json()
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    res.status(400).json({
      error: 'Invalid JSON request body.',
      code: 'validation_error',
    });
    return;
  }

  if (err instanceof AIProviderError) {
    res.status(err.httpStatus).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (err instanceof HttpError) {
    const payload = {
      error: err.message,
      code: err.code,
    };
    if (err.details) {
      payload.details = err.details;
    }
    if (typeof err.retryAfter === 'number') {
      payload.retry_after = err.retryAfter;
    }
    res.status(err.status).json(payload);
    return;
  }

  // Log only safe metadata — never request body, headers, or credentials.
  console.error(
    `[zivora] Unhandled API error on ${req.method} ${req.path} (type=${err?.name || 'Error'})`
  );
  res.status(500).json({
    error: 'An internal server error occurred.',
    code: 'internal_server_error',
  });
}
