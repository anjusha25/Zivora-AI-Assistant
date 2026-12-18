"""Automated tests for Phase 4 Google Gemini AI service layer and DRF endpoint."""

import importlib.util
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.conf import settings
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from django.urls import reverse
from google.genai import errors as genai_errors
import httpx
from rest_framework import status
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.ai.services import (
    AIAuthenticationError,
    AIConfigurationError,
    AIRateLimitError,
    AIResponse,
    AIResponseError,
    AIService,
    AITimeoutError,
    ChatMessage,
    GeminiProvider,
    get_ai_provider,
    get_registered_providers,
)
from apps.ai.views import GenerateReplyView


def _make_mock_response(text="Hello from Gemini", prompt_tokens=10, output_tokens=12):
    usage = SimpleNamespace(
        prompt_token_count=prompt_tokens,
        candidates_token_count=output_tokens,
        total_token_count=prompt_tokens + output_tokens,
    )
    return SimpleNamespace(text=text, usage_metadata=usage)


class AIProviderArchitectureTests(SimpleTestCase):
    """Verify modular provider factory, config validation, and secret safety."""

    def test_only_gemini_provider_is_registered_in_phase_4(self):
        self.assertEqual(get_registered_providers(), ("gemini",))
        self.assertIsNone(importlib.util.find_spec("openai"))

    def test_unsupported_provider_raises_configuration_error(self):
        with self.assertRaises(AIConfigurationError):
            get_ai_provider("openai")
        with self.assertRaises(AIConfigurationError):
            get_ai_provider("nonexistent")

    @override_settings(
        AI_PROVIDER="gemini",
        GEMINI_API_KEY="AIzaSyFakeTestSecretKeyNeverLogMe12345",
        GEMINI_MODEL="gemini-2.5-flash",
        GEMINI_TIMEOUT_SECONDS=25.0,
        GEMINI_MAX_RETRIES=2,
        GEMINI_RETRY_BACKOFF_SECONDS=0.0,
    )
    def test_provider_initialization_uses_env_settings_and_hides_api_key(self):
        with patch("apps.ai.services.gemini_provider.genai.Client") as mock_client_cls:
            provider = get_ai_provider()

        self.assertIsInstance(provider, GeminiProvider)
        self.assertEqual(provider.provider_name, "gemini")
        self.assertEqual(provider.model, "gemini-2.5-flash")
        self.assertEqual(provider.timeout_seconds, 25.0)
        self.assertEqual(provider.max_retries, 2)

        # Verify timeout converted to milliseconds for google-genai HttpOptions
        mock_client_cls.assert_called_once()
        call_kwargs = mock_client_cls.call_args.kwargs
        self.assertEqual(call_kwargs["http_options"].timeout, 25000)

        # Verify repr never exposes the API key
        self.assertNotIn("AIzaSyFakeTestSecretKeyNeverLogMe12345", repr(provider))

    def test_missing_or_placeholder_api_key_raises_configuration_error(self):
        for bad_key in ("", "   ", "replace-with-your-google-ai-studio-gemini-api-key"):
            with self.assertRaises(AIConfigurationError) as ctx:
                GeminiProvider(api_key=bad_key, model="gemini-2.5-flash")
            if bad_key.strip():
                self.assertNotIn(bad_key.strip(), str(ctx.exception))

    def test_invalid_timeout_and_retry_bounds_raise_configuration_error(self):
        fake_client = MagicMock()
        with self.assertRaises(AIConfigurationError):
            GeminiProvider(
                api_key="test-key-value",
                model="gemini-2.5-flash",
                timeout_seconds=0,
                client=fake_client,
            )
        with self.assertRaises(AIConfigurationError):
            GeminiProvider(
                api_key="test-key-value",
                model="gemini-2.5-flash",
                max_retries=-1,
                client=fake_client,
            )
        with self.assertRaises(AIConfigurationError):
            GeminiProvider(
                api_key="test-key-value",
                model="gemini-2.5-flash",
                max_retries=99,
                client=fake_client,
            )


class GeminiProviderBehaviorTests(SimpleTestCase):
    """Verify Gemini request construction, multi-turn history, retries, and error handling."""

    def _build_provider(self, mock_client, max_retries=2):
        return GeminiProvider(
            api_key="AIzaSySuperSecretNeverLogValue999",
            model="gemini-2.5-flash",
            timeout_seconds=15.0,
            max_retries=max_retries,
            retry_backoff_seconds=0.0,
            client=mock_client,
        )

    def test_successful_single_turn_response(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = _make_mock_response(
            "ZIVORA Gemini reply", prompt_tokens=8, output_tokens=14
        )
        provider = self._build_provider(mock_client)

        result = provider.generate_reply("Explain Django middleware briefly.")

        self.assertEqual(result.text, "ZIVORA Gemini reply")
        self.assertEqual(result.provider, "gemini")
        self.assertEqual(result.model, "gemini-2.5-flash")
        self.assertEqual(
            result.usage,
            {
                "prompt_token_count": 8,
                "candidates_token_count": 14,
                "total_token_count": 22,
            },
        )
        mock_client.models.generate_content.assert_called_once()

    def test_multi_turn_history_and_system_instruction(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = _make_mock_response(
            "Follow-up answer"
        )
        provider = self._build_provider(mock_client)
        service = AIService(provider=provider)

        result = service.generate_reply(
            "What about refresh tokens?",
            history=[
                {"role": "system", "content": "Be concise."},
                {"role": "user", "content": "Explain JWT."},
                {"role": "assistant", "content": "JWT is a signed token."},
            ],
            system_instruction="You are ZIVORA.",
        )

        self.assertEqual(result.text, "Follow-up answer")
        call_kwargs = mock_client.models.generate_content.call_args.kwargs
        contents = call_kwargs["contents"]
        self.assertEqual(len(contents), 3)
        self.assertEqual([c.role for c in contents], ["user", "model", "user"])
        self.assertEqual(contents[0].parts[0].text, "Explain JWT.")
        self.assertEqual(contents[1].parts[0].text, "JWT is a signed token.")
        self.assertEqual(contents[2].parts[0].text, "What about refresh tokens?")
        self.assertEqual(
            call_kwargs["config"].system_instruction,
            "You are ZIVORA.\n\nBe concise.",
        )

    def test_invalid_api_key_raises_auth_error_without_retries(self):
        for code, payload in (
            (400, {"error": {"status": "INVALID_ARGUMENT", "message": "API key not valid"}}),
            (401, {"error": {"status": "UNAUTHENTICATED", "message": "Invalid credentials"}}),
            (403, {"error": {"status": "PERMISSION_DENIED", "message": "API key forbidden"}}),
        ):
            mock_client = MagicMock()
            mock_client.models.generate_content.side_effect = genai_errors.APIError(
                code, payload
            )
            provider = self._build_provider(mock_client, max_retries=2)

            with self.assertRaises(AIAuthenticationError) as ctx:
                provider.generate_reply("Hello")

            # Must not retry authentication failures
            self.assertEqual(mock_client.models.generate_content.call_count, 1)
            self.assertNotIn("AIzaSySuperSecretNeverLogValue999", str(ctx.exception))

    def test_timeout_retries_bounded_then_raises_timeout_error(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = httpx.ReadTimeout(
            "Read timed out"
        )
        provider = self._build_provider(mock_client, max_retries=2)

        with self.assertRaises(AITimeoutError):
            provider.generate_reply("Hello")

        # 1 initial attempt + 2 bounded retries = 3 total attempts
        self.assertEqual(mock_client.models.generate_content.call_count, 3)

    def test_rate_limit_429_retries_bounded_then_raises_rate_limit_error(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = genai_errors.APIError(
            429,
            {"error": {"status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded"}},
        )
        provider = self._build_provider(mock_client, max_retries=2)

        with self.assertRaises(AIRateLimitError):
            provider.generate_reply("Hello")

        self.assertEqual(mock_client.models.generate_content.call_count, 3)

    def test_transient_503_recovers_on_retry(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = [
            genai_errors.APIError(
                503,
                {"error": {"status": "UNAVAILABLE", "message": "Temporarily unavailable"}},
            ),
            _make_mock_response("Recovered reply"),
        ]
        provider = self._build_provider(mock_client, max_retries=2)

        result = provider.generate_reply("Hello")

        self.assertEqual(result.text, "Recovered reply")
        self.assertEqual(mock_client.models.generate_content.call_count, 2)

    def test_empty_response_raises_response_error(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = _make_mock_response("   ")
        provider = self._build_provider(mock_client, max_retries=2)

        with self.assertRaises(AIResponseError):
            provider.generate_reply("Hello")

        self.assertEqual(mock_client.models.generate_content.call_count, 1)

    def test_logs_never_expose_api_key_or_private_prompt(self):
        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = genai_errors.APIError(
            429,
            {"error": {"status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded"}},
        )
        provider = self._build_provider(mock_client, max_retries=0)
        private_prompt = "PRIVATE_MEDICAL_OR_FINANCIAL_SECRET_PROMPT_XYZ"

        with self.assertLogs("apps.ai.services.gemini_provider", level="WARNING") as logs:
            with self.assertRaises(AIRateLimitError):
                provider.generate_reply(private_prompt)

        combined_logs = "\n".join(logs.output)
        self.assertNotIn("AIzaSySuperSecretNeverLogValue999", combined_logs)
        self.assertNotIn(private_prompt, combined_logs)

    def test_chat_service_validates_inputs(self):
        service = AIService(provider=MagicMock())
        with self.assertRaises(ValueError):
            service.generate_reply("   ")
        with self.assertRaises(ValueError):
            ChatMessage(role="hacker", content="test")
        with self.assertRaises(ValueError):
            ChatMessage(role="user", content="   ")


class AIGenerateEndpointUnitTests(SimpleTestCase):
    """Verify DRF /api/ai/generate/ authentication, validation, and error mapping."""

    def setUp(self):
        cache.clear()
        self.factory = APIRequestFactory()
        self.view = GenerateReplyView.as_view()
        self.url = reverse("ai-generate")
        self.fake_user = SimpleNamespace(pk=1, is_authenticated=True, username="tester")

    def tearDown(self):
        cache.clear()

    def test_unauthenticated_request_is_rejected_with_401(self):
        response = self.client.post(
            self.url,
            {"prompt": "Hello"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(response.data["code"], "authentication_error")

    def test_authenticated_request_returns_200_with_gemini_reply(self):
        request = self.factory.post(
            self.url,
            {
                "prompt": "Summarize ZIVORA architecture.",
                "history": [
                    {"role": "user", "content": "Hi"},
                    {"role": "assistant", "content": "Hello!"},
                ],
            },
            format="json",
        )
        force_authenticate(request, user=self.fake_user)

        expected = AIResponse(
            text="ZIVORA uses React, Django DRF, MySQL 8.0, and Gemini.",
            provider="gemini",
            model="gemini-2.5-flash",
            usage={"total_token_count": 25},
        )
        with patch("apps.ai.views.AIService.generate_reply", return_value=expected) as mock_gen:
            response = self.view(request)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["reply"], expected.text)
        self.assertEqual(response.data["provider"], "gemini")
        self.assertEqual(response.data["model"], "gemini-2.5-flash")
        self.assertEqual(response.data["usage"], {"total_token_count": 25})
        mock_gen.assert_called_once()

    def test_invalid_payload_returns_400(self):
        request = self.factory.post(
            self.url,
            {"prompt": "   ", "history": [{"role": "invalid", "content": "hi"}]},
            format="json",
        )
        force_authenticate(request, user=self.fake_user)
        response = self.view(request)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data["code"], "validation_error")
        self.assertIn("prompt", response.data["details"])
        self.assertIn("history", response.data["details"])

    def test_ai_chat_rate_throttle_returns_429_json(self):
        tight_rf = {
            **settings.REST_FRAMEWORK,
            "DEFAULT_THROTTLE_RATES": {
                **settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"],
                "ai_chat": "1/minute",
            },
        }
        expected = AIResponse(text="OK", provider="gemini", model="gemini-2.5-flash")
        with override_settings(REST_FRAMEWORK=tight_rf):
            with patch("apps.ai.views.AIService.generate_reply", return_value=expected):
                req1 = self.factory.post(self.url, {"prompt": "First"}, format="json")
                force_authenticate(req1, user=self.fake_user)
                resp1 = self.view(req1)

                req2 = self.factory.post(self.url, {"prompt": "Second"}, format="json")
                force_authenticate(req2, user=self.fake_user)
                resp2 = self.view(req2)

        self.assertEqual(resp1.status_code, status.HTTP_200_OK)
        self.assertEqual(resp2.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertEqual(resp2.data["code"], "rate_limit_exceeded")

    def test_provider_errors_map_to_safe_http_status_codes(self):
        cases = [
            (AIConfigurationError("Not configured"), status.HTTP_503_SERVICE_UNAVAILABLE, "ai_configuration_error"),
            (AIAuthenticationError("Auth failed"), status.HTTP_502_BAD_GATEWAY, "ai_authentication_error"),
            (AIRateLimitError("Rate limited"), status.HTTP_429_TOO_MANY_REQUESTS, "ai_rate_limit"),
            (AITimeoutError("Timed out"), status.HTTP_504_GATEWAY_TIMEOUT, "ai_timeout"),
            (AIResponseError("Empty response"), status.HTTP_502_BAD_GATEWAY, "ai_response_error"),
        ]
        for exc, expected_status, expected_code in cases:
            request = self.factory.post(self.url, {"prompt": "Test"}, format="json")
            force_authenticate(request, user=self.fake_user)
            with patch("apps.ai.views.AIService.generate_reply", side_effect=exc):
                response = self.view(request)
            self.assertEqual(response.status_code, expected_status)
            self.assertEqual(response.data["code"], expected_code)
            self.assertIn("error", response.data)
