"""Application-level AI chat service orchestrating prompt submission."""

from collections.abc import Mapping, Sequence

from apps.ai.services.base import AIResponse, BaseAIProvider, ChatMessage
from apps.ai.services.factory import get_ai_provider


class AIService:
    """Facade used by Django views and future conversation workflows."""

    def __init__(self, provider: BaseAIProvider | None = None) -> None:
        self._provider = provider

    def _get_provider(self) -> BaseAIProvider:
        if self._provider is not None:
            return self._provider
        return get_ai_provider()

    @staticmethod
    def _normalize_history(
        history: Sequence[ChatMessage | Mapping[str, str]] | None,
    ) -> list[ChatMessage]:
        if not history:
            return []

        normalized: list[ChatMessage] = []
        for item in history:
            if isinstance(item, ChatMessage):
                normalized.append(item)
            elif isinstance(item, Mapping):
                normalized.append(
                    ChatMessage(
                        role=str(item.get("role", "")),
                        content=str(item.get("content", "")),
                    )
                )
            else:
                raise ValueError(
                    "Each history entry must be a ChatMessage or mapping with 'role' and 'content'."
                )
        return normalized

    def generate_reply(
        self,
        prompt: str,
        *,
        history: Sequence[ChatMessage | Mapping[str, str]] | None = None,
        system_instruction: str | None = None,
    ) -> AIResponse:
        cleaned_prompt = (prompt or "").strip()
        if not cleaned_prompt:
            raise ValueError("Prompt cannot be empty.")

        normalized_history = self._normalize_history(history)
        provider = self._get_provider()
        return provider.generate_reply(
            cleaned_prompt,
            history=normalized_history,
            system_instruction=system_instruction,
        )
