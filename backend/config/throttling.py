"""Scoped DRF throttle classes protecting auth and Gemini chat endpoints."""

from rest_framework.settings import api_settings
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle


class AuthRateThrottle(AnonRateThrottle):
    """Strict IP-based rate limit for registration, login, and token refresh endpoints."""

    scope = "auth"

    def get_rate(self):
        return api_settings.DEFAULT_THROTTLE_RATES.get(self.scope)


class AIChatRateThrottle(UserRateThrottle):
    """Per-user rate limit for Gemini prompt and conversation send endpoints."""

    scope = "ai_chat"

    def get_rate(self):
        return api_settings.DEFAULT_THROTTLE_RATES.get(self.scope)
