/**
 * Domain exceptions for the ZIVORA Node.js AI service layer.
 * Carries safe messages and HTTP statuses without leaking keys or prompts.
 */

export class AIProviderError extends Error {
  constructor(
    message = 'The AI service encountered an unexpected error.',
    { code = 'ai_provider_error', httpStatus = 502 } = {}
  ) {
    super(message);
    this.name = 'AIProviderError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export class AIConfigurationError extends AIProviderError {
  constructor(message = 'AI service is not properly configured.') {
    super(message, { code: 'ai_configuration_error', httpStatus: 503 });
    this.name = 'AIConfigurationError';
  }
}

export class AIAuthenticationError extends AIProviderError {
  constructor(message = 'AI service authentication failed.') {
    super(message, { code: 'ai_authentication_error', httpStatus: 502 });
    this.name = 'AIAuthenticationError';
  }
}

export class AIRateLimitError extends AIProviderError {
  constructor(message = 'AI service is temporarily rate-limited. Please retry shortly.') {
    super(message, { code: 'ai_rate_limit', httpStatus: 429 });
    this.name = 'AIRateLimitError';
  }
}

export class AITimeoutError extends AIProviderError {
  constructor(message = 'AI service request timed out. Please try again.') {
    super(message, { code: 'ai_timeout', httpStatus: 504 });
    this.name = 'AITimeoutError';
  }
}

export class AIResponseError extends AIProviderError {
  constructor(message = 'AI service returned an invalid or empty response.') {
    super(message, { code: 'ai_response_error', httpStatus: 502 });
    this.name = 'AIResponseError';
  }
}
