"""Modular AI provider registry and factory.

Only Google Gemini is registered and implemented in Phase 4. Additional
providers can be registered here in future phases without changing callers.
"""

from collections.abc import Callable

from django.conf import settings

from apps.ai.services.base import BaseAIProvider
from apps.ai.services.exceptions import AIConfigurationError
from apps.ai.services.gemini_provider import GeminiProvider

ProviderBuilder = Callable[[], BaseAIProvider]


def _build_gemini_provider() -> BaseAIProvider:
    return GeminiProvider(
        api_key=getattr(settings, "GEMINI_API_KEY", ""),
        model=getattr(settings, "GEMINI_MODEL", "gemini-2.5-flash"),
        timeout_seconds=getattr(settings, "GEMINI_TIMEOUT_SECONDS", 30.0),
        max_retries=getattr(settings, "GEMINI_MAX_RETRIES", 2),
        retry_backoff_seconds=getattr(settings, "GEMINI_RETRY_BACKOFF_SECONDS", 1.0),
    )


_PROVIDER_REGISTRY: dict[str, ProviderBuilder] = {
    "gemini": _build_gemini_provider,
}


def get_registered_providers() -> tuple[str, ...]:
    """Return names of currently implemented AI providers."""
    return tuple(_PROVIDER_REGISTRY.keys())


def get_ai_provider(provider_name: str | None = None) -> BaseAIProvider:
    """Instantiate and return the configured AI provider."""
    selected = (
        provider_name
        if provider_name is not None
        else getattr(settings, "AI_PROVIDER", "gemini")
    )
    normalized = (selected or "").strip().lower()

    builder = _PROVIDER_REGISTRY.get(normalized)
    if builder is None:
        supported = ", ".join(get_registered_providers())
        raise AIConfigurationError(
            f"Unsupported AI provider '{selected}'. Supported providers: {supported}."
        )

    return builder()
