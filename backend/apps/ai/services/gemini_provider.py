"""Google Gemini AI provider implemented with the official `google-genai` SDK."""

from collections.abc import Sequence
import logging
import time
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
import httpx

from apps.ai.services.base import AIResponse, BaseAIProvider, ChatMessage
from apps.ai.services.exceptions import (
    AIAuthenticationError,
    AIConfigurationError,
    AIProviderError,
    AIRateLimitError,
    AIResponseError,
    AITimeoutError,
)

logger = logging.getLogger(__name__)

MAX_ALLOWED_RETRIES = 5
PLACEHOLDER_KEY_PREFIXES = ("replace-with-", "your-", "changeme")


def _is_placeholder_key(value: str) -> bool:
    lowered = value.strip().lower()
    return any(lowered.startswith(prefix) for prefix in PLACEHOLDER_KEY_PREFIXES)


class GeminiProvider(BaseAIProvider):
    """Google Gemini provider using the official Google Gen AI Python SDK."""

    provider_name = "gemini"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        timeout_seconds: float = 30.0,
        max_retries: int = 2,
        retry_backoff_seconds: float = 1.0,
        client: Any | None = None,
    ) -> None:
        cleaned_key = (api_key or "").strip()
        if not cleaned_key or _is_placeholder_key(cleaned_key):
            raise AIConfigurationError(
                "GEMINI_API_KEY is not configured. Set a valid Google AI Studio key in backend/.env."
            )

        cleaned_model = (model or "").strip()
        if not cleaned_model:
            raise AIConfigurationError("GEMINI_MODEL must be a non-empty model name.")

        if timeout_seconds <= 0:
            raise AIConfigurationError("GEMINI_TIMEOUT_SECONDS must be greater than zero.")

        if max_retries < 0 or max_retries > MAX_ALLOWED_RETRIES:
            raise AIConfigurationError(
                f"GEMINI_MAX_RETRIES must be between 0 and {MAX_ALLOWED_RETRIES}."
            )

        if retry_backoff_seconds < 0:
            raise AIConfigurationError("GEMINI_RETRY_BACKOFF_SECONDS cannot be negative.")

        self._api_key = cleaned_key
        self.model = cleaned_model
        self.timeout_seconds = float(timeout_seconds)
        self.max_retries = int(max_retries)
        self.retry_backoff_seconds = float(retry_backoff_seconds)

        if client is not None:
            self._client = client
        else:
            timeout_ms = max(1, int(self.timeout_seconds * 1000))
            self._client = genai.Client(
                api_key=self._api_key,
                http_options=genai_types.HttpOptions(timeout=timeout_ms),
            )

    def __repr__(self) -> str:
        # Never expose self._api_key in repr/logs/debuggers.
        return (
            f"GeminiProvider(model={self.model!r}, "
            f"timeout_seconds={self.timeout_seconds}, "
            f"max_retries={self.max_retries})"
        )

    def _build_contents_and_system_instruction(
        self,
        prompt: str,
        history: Sequence[ChatMessage] | None,
        system_instruction: str | None,
    ) -> tuple[list[genai_types.Content], str | None]:
        contents: list[genai_types.Content] = []
        system_parts: list[str] = []

        if system_instruction and system_instruction.strip():
            system_parts.append(system_instruction.strip())

        for msg in history or ():
            if msg.role == "system":
                system_parts.append(msg.content)
            else:
                gemini_role = "model" if msg.role == "assistant" else "user"
                contents.append(
                    genai_types.Content(
                        role=gemini_role,
                        parts=[genai_types.Part.from_text(text=msg.content)],
                    )
                )

        contents.append(
            genai_types.Content(
                role="user",
                parts=[genai_types.Part.from_text(text=prompt)],
            )
        )

        combined_system = "\n\n".join(system_parts) if system_parts else None
        return contents, combined_system

    def _extract_usage(self, response: Any) -> dict[str, int] | None:
        usage_meta = getattr(response, "usage_metadata", None)
        if usage_meta is None:
            return None

        usage: dict[str, int] = {}
        for field in (
            "prompt_token_count",
            "candidates_token_count",
            "total_token_count",
        ):
            value = getattr(usage_meta, field, None)
            if isinstance(value, int):
                usage[field] = value
        return usage or None

    def _classify_api_error(
        self, exc: genai_errors.APIError
    ) -> tuple[AIProviderError, bool]:
        """Map google-genai APIError to a safe domain error and retryability flag."""
        status_code = getattr(exc, "code", None)
        error_text = f"{getattr(exc, 'status', '')} {getattr(exc, 'message', '')}".lower()

        if status_code in (401, 403) or (
            status_code == 400
            and ("api_key_invalid" in error_text or "api key" in error_text)
        ):
            return (
                AIAuthenticationError(
                    "Google Gemini rejected the configured API key."
                ),
                False,
            )

        if status_code == 429 or "resource_exhausted" in error_text:
            return (
                AIRateLimitError(
                    "Google Gemini rate limit or quota exceeded. Please try again shortly."
                ),
                True,
            )

        if status_code in (408, 504) or "deadline_exceeded" in error_text:
            return (
                AITimeoutError("Google Gemini request timed out."),
                True,
            )

        if isinstance(status_code, int) and status_code >= 500:
            return (
                AIResponseError(
                    "Google Gemini service is temporarily unavailable."
                ),
                True,
            )

        return (
            AIResponseError(
                "Google Gemini could not process the request."
            ),
            False,
        )

    def _sleep_before_retry(self, attempt: int) -> None:
        if self.retry_backoff_seconds <= 0:
            return
        delay = self.retry_backoff_seconds * (2**attempt)
        time.sleep(delay)

    def generate_reply(
        self,
        prompt: str,
        *,
        history: Sequence[ChatMessage] | None = None,
        system_instruction: str | None = None,
    ) -> AIResponse:
        cleaned_prompt = (prompt or "").strip()
        if not cleaned_prompt:
            raise ValueError("Prompt cannot be empty.")

        contents, combined_system = self._build_contents_and_system_instruction(
            cleaned_prompt,
            history,
            system_instruction,
        )

        config = (
            genai_types.GenerateContentConfig(system_instruction=combined_system)
            if combined_system
            else None
        )

        total_attempts = self.max_retries + 1
        last_error: AIProviderError | None = None

        for attempt in range(total_attempts):
            try:
                kwargs: dict[str, Any] = {
                    "model": self.model,
                    "contents": contents,
                }
                if config is not None:
                    kwargs["config"] = config

                response = self._client.models.generate_content(**kwargs)
                text = (getattr(response, "text", None) or "").strip()
                if not text:
                    logger.warning(
                        "Gemini returned empty response text (model=%s, attempt=%d/%d)",
                        self.model,
                        attempt + 1,
                        total_attempts,
                    )
                    raise AIResponseError(
                        "Google Gemini returned an empty response."
                    )

                return AIResponse(
                    text=text,
                    provider=self.provider_name,
                    model=self.model,
                    usage=self._extract_usage(response),
                )

            except AIResponseError:
                raise

            except (TimeoutError, httpx.TimeoutException):
                last_error = AITimeoutError("Google Gemini request timed out.")
                retryable = True
                logger.warning(
                    "Gemini request timed out (model=%s, attempt=%d/%d)",
                    self.model,
                    attempt + 1,
                    total_attempts,
                )

            except genai_errors.APIError as exc:
                last_error, retryable = self._classify_api_error(exc)
                logger.warning(
                    "Gemini API error (model=%s, status_code=%s, error_code=%s, attempt=%d/%d)",
                    self.model,
                    getattr(exc, "code", None),
                    last_error.code,
                    attempt + 1,
                    total_attempts,
                )

            except httpx.HTTPError:
                last_error = AIResponseError(
                    "Unable to reach Google Gemini service."
                )
                retryable = True
                logger.warning(
                    "Gemini network transport error (model=%s, attempt=%d/%d)",
                    self.model,
                    attempt + 1,
                    total_attempts,
                )

            except Exception:
                logger.error(
                    "Unexpected error while invoking Gemini provider (model=%s)",
                    self.model,
                )
                raise AIProviderError(
                    "An unexpected error occurred while contacting the AI service."
                )

            if not retryable or attempt >= total_attempts - 1:
                assert last_error is not None
                raise last_error

            self._sleep_before_retry(attempt)

        raise last_error or AIProviderError()
