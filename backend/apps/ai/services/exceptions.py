"""Domain exceptions for the ZIVORA AI service layer.

All exceptions carry safe, non-sensitive error messages and HTTP status codes
suitable for API responses without exposing API keys, prompts, or stack traces.
"""


class AIProviderError(Exception):
    """Base exception for AI provider errors."""

    default_message = "The AI service encountered an unexpected error."
    code = "ai_provider_error"
    http_status = 502

    def __init__(self, message: str | None = None):
        super().__init__(message or self.default_message)


class AIConfigurationError(AIProviderError):
    """Raised when AI provider configuration is missing or invalid."""

    default_message = "AI service is not properly configured."
    code = "ai_configuration_error"
    http_status = 503


class AIAuthenticationError(AIProviderError):
    """Raised when the AI provider rejects authentication credentials."""

    default_message = "AI service authentication failed."
    code = "ai_authentication_error"
    http_status = 502


class AIRateLimitError(AIProviderError):
    """Raised when the AI provider rate limit or quota is exceeded."""

    default_message = "AI service is temporarily rate-limited. Please retry shortly."
    code = "ai_rate_limit"
    http_status = 429


class AITimeoutError(AIProviderError):
    """Raised when an AI provider request exceeds the configured timeout."""

    default_message = "AI service request timed out. Please try again."
    code = "ai_timeout"
    http_status = 504


class AIResponseError(AIProviderError):
    """Raised when the AI provider returns an empty, blocked, or invalid response."""

    default_message = "AI service returned an invalid or empty response."
    code = "ai_response_error"
    http_status = 502
