"""Abstract AI provider contract and shared data models.

Designed to allow additional AI providers to be registered cleanly in the
future while keeping Google Gemini as the sole implemented provider in Phase 4.
"""

from abc import ABC, abstractmethod
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

VALID_MESSAGE_ROLES = frozenset({"user", "assistant", "system"})


@dataclass(frozen=True)
class ChatMessage:
    """Normalized conversation turn passed to an AI provider."""

    role: str
    content: str

    def __post_init__(self) -> None:
        normalized_role = (self.role or "").strip().lower()
        if normalized_role not in VALID_MESSAGE_ROLES:
            raise ValueError(
                f"Invalid message role '{self.role}'. "
                f"Expected one of: {', '.join(sorted(VALID_MESSAGE_ROLES))}."
            )
        normalized_content = (self.content or "").strip()
        if not normalized_content:
            raise ValueError("Message content cannot be empty.")

        object.__setattr__(self, "role", normalized_role)
        object.__setattr__(self, "content", normalized_content)


@dataclass(frozen=True)
class AIResponse:
    """Normalized response returned by an AI provider."""

    text: str
    provider: str
    model: str
    usage: dict[str, Any] | None = None


class BaseAIProvider(ABC):
    """Abstract interface implemented by all ZIVORA AI providers."""

    provider_name: str = ""

    @abstractmethod
    def generate_reply(
        self,
        prompt: str,
        *,
        history: Sequence[ChatMessage] | None = None,
        system_instruction: str | None = None,
    ) -> AIResponse:
        """Generate a text reply for the given user prompt and optional history."""
