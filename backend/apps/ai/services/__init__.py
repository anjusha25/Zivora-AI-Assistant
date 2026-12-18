"""
ZIVORA AI Service Layer.

Google Gemini (via the official `google-genai` Python SDK) is the sole
implemented AI provider. All external AI communication stays strictly inside
this backend package.
"""

from apps.ai.services.base import AIResponse, BaseAIProvider, ChatMessage
from apps.ai.services.chat_service import AIService
from apps.ai.services.exceptions import (
    AIAuthenticationError,
    AIConfigurationError,
    AIProviderError,
    AIRateLimitError,
    AIResponseError,
    AITimeoutError,
)
from apps.ai.services.factory import get_ai_provider, get_registered_providers
from apps.ai.services.gemini_provider import GeminiProvider

__all__ = [
    "AIAuthenticationError",
    "AIConfigurationError",
    "AIProviderError",
    "AIRateLimitError",
    "AIResponse",
    "AIResponseError",
    "AIService",
    "AITimeoutError",
    "BaseAIProvider",
    "ChatMessage",
    "GeminiProvider",
    "get_ai_provider",
    "get_registered_providers",
]
