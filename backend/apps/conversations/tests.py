"""Phase 5 automated tests for persistent Conversations, Messages, and ownership isolation."""

import uuid
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import models
from django.db.migrations.loader import MigrationLoader
from django.test import SimpleTestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIRequestFactory, APITestCase, force_authenticate

from apps.ai.services import AIResponse, AITimeoutError, ChatMessage
from apps.conversations.models import (
    DEFAULT_CONVERSATION_TITLE,
    Conversation,
    Message,
)
from apps.conversations.serializers import (
    ConversationCreateSerializer,
    ConversationRenameSerializer,
    CreateMessageSerializer,
    SendMessageRequestSerializer,
)
from apps.conversations.services import derive_title_from_text
from apps.conversations.views import ConversationSendReplyView
from config.throttling import AIChatRateThrottle

User = get_user_model()


class ConversationModelAndMigrationTests(SimpleTestCase):
    """Offline tests verifying models, indexes, non-leaking __str__, and migration graph."""

    def test_conversation_model_schema_and_indexes(self):
        id_field = Conversation._meta.get_field("id")
        user_field = Conversation._meta.get_field("user")
        title_field = Conversation._meta.get_field("title")

        self.assertIsInstance(id_field, models.UUIDField)
        self.assertTrue(id_field.primary_key)
        self.assertEqual(user_field.remote_field.on_delete, models.CASCADE)
        self.assertEqual(title_field.max_length, 255)
        self.assertEqual(title_field.default, DEFAULT_CONVERSATION_TITLE)
        self.assertEqual(Conversation._meta.ordering, ["-updated_at", "-created_at"])

        index_names = {idx.name for idx in Conversation._meta.indexes}
        self.assertIn("conv_user_updated_idx", index_names)
        self.assertIn("conv_user_created_idx", index_names)

    def test_message_model_schema_ordering_and_indexes(self):
        id_field = Message._meta.get_field("id")
        conv_field = Message._meta.get_field("conversation")
        seq_field = Message._meta.get_field("sequence")
        role_field = Message._meta.get_field("role")

        self.assertIsInstance(id_field, models.UUIDField)
        self.assertTrue(id_field.primary_key)
        self.assertEqual(conv_field.remote_field.on_delete, models.CASCADE)
        self.assertIsInstance(seq_field, models.PositiveIntegerField)
        self.assertEqual(
            {choice[0] for choice in role_field.choices},
            {"user", "assistant", "system"},
        )
        self.assertEqual(Message._meta.ordering, ["created_at", "sequence", "id"])

        index_names = {idx.name for idx in Message._meta.indexes}
        self.assertIn("msg_conv_created_idx", index_names)
        self.assertIn("msg_conv_created_seq_idx", index_names)
        self.assertIn("msg_conv_seq_idx", index_names)

    def test_model_str_methods_never_expose_private_content(self):
        conv = Conversation(title="SUPER_PRIVATE_MEDICAL_TITLE")
        msg = Message(role=Message.Role.USER, content="SUPER_PRIVATE_USER_PROMPT")
        self.assertNotIn("SUPER_PRIVATE_MEDICAL_TITLE", str(conv))
        self.assertNotIn("SUPER_PRIVATE_USER_PROMPT", str(msg))

    def test_initial_migration_loads_cleanly_in_graph(self):
        loader = MigrationLoader(connection=None, load=True)
        key = ("conversations", "0001_initial")
        self.assertIn(key, loader.disk_migrations)

        migration = loader.disk_migrations[key]
        op_types = [type(op).__name__ for op in migration.operations]
        self.assertEqual(op_types.count("CreateModel"), 2)
        self.assertEqual(op_types.count("AddIndex"), 3)

    def test_derive_title_from_text(self):
        self.assertEqual(derive_title_from_text("   "), DEFAULT_CONVERSATION_TITLE)
        self.assertEqual(derive_title_from_text("  Hello   world  "), "Hello world")
        long_text = "A" * 100
        derived = derive_title_from_text(long_text, max_length=20)
        self.assertLessEqual(len(derived), 20)
        self.assertTrue(derived.endswith("…"))


class ConversationSerializerAndSecurityUnitTests(SimpleTestCase):
    """Offline tests verifying authentication enforcement, serializer rules, and error safety."""

    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()

    def test_unauthenticated_requests_are_rejected_with_401(self):
        sample_id = uuid.uuid4()
        endpoints = [
            ("get", reverse("conversation-list")),
            ("post", reverse("conversation-list")),
            ("get", reverse("conversation-detail", kwargs={"pk": sample_id})),
            ("patch", reverse("conversation-detail", kwargs={"pk": sample_id})),
            ("delete", reverse("conversation-detail", kwargs={"pk": sample_id})),
            ("get", reverse("conversation-messages", kwargs={"pk": sample_id})),
            ("post", reverse("conversation-messages", kwargs={"pk": sample_id})),
            ("post", reverse("conversation-send")),
            ("post", reverse("conversation-send-by-id", kwargs={"pk": sample_id})),
        ]
        for method, url in endpoints:
            resp = getattr(self.client, method)(
                url,
                data={},
                content_type="application/json",
            )
            self.assertEqual(
                resp.status_code,
                status.HTTP_401_UNAUTHORIZED,
                msg=f"{method.upper()} {url} should require authentication",
            )
            self.assertEqual(resp.data["code"], "authentication_error")

    def test_send_view_applies_ai_chat_rate_throttle(self):
        self.assertIn(AIChatRateThrottle, ConversationSendReplyView.throttle_classes)

    def test_serializer_validation_rules(self):
        create_s = ConversationCreateSerializer(data={"title": "   "})
        self.assertTrue(create_s.is_valid(), create_s.errors)
        self.assertEqual(create_s.validated_data["title"], DEFAULT_CONVERSATION_TITLE)

        rename_s = ConversationRenameSerializer(data={"title": "   "})
        self.assertFalse(rename_s.is_valid())
        self.assertIn("title", rename_s.errors)

        msg_s = CreateMessageSerializer(data={"role": "invalid", "content": "   "})
        self.assertFalse(msg_s.is_valid())
        self.assertIn("role", msg_s.errors)
        self.assertIn("content", msg_s.errors)

        send_s = SendMessageRequestSerializer(data={"prompt": "   "})
        self.assertFalse(send_s.is_valid())
        self.assertIn("prompt", send_s.errors)

    def test_send_view_maps_ai_provider_errors_safely(self):
        factory = APIRequestFactory()
        request = factory.post(
            reverse("conversation-send"),
            {"prompt": "Private user question"},
            format="json",
        )
        fake_user = SimpleNamespace(pk=1, is_authenticated=True, username="tester")
        force_authenticate(request, user=fake_user)

        with patch(
            "apps.conversations.views.send_message_and_get_reply",
            side_effect=AITimeoutError("Google Gemini request timed out."),
        ):
            response = ConversationSendReplyView.as_view()(request)

        self.assertEqual(response.status_code, status.HTTP_504_GATEWAY_TIMEOUT)
        self.assertEqual(response.data["code"], "ai_timeout")
        self.assertNotIn("Private user question", str(response.data))


class ConversationPersistenceIntegrationTests(APITestCase):
    """Live MySQL 8.0 CE integration tests for CRUD, ordering, continuation, and ownership."""

    def setUp(self):
        cache.clear()
        self.user_a = User.objects.create_user(
            username="alice_zivora",
            email="alice@zivora.local",
            password="StrongPassword#A2026!",
        )
        self.user_b = User.objects.create_user(
            username="bob_zivora",
            email="bob@zivora.local",
            password="StrongPassword#B2026!",
        )
        self.list_url = reverse("conversation-list")
        self.send_url = reverse("conversation-send")

    def test_create_retrieve_chronological_messages_rename_and_delete(self):
        self.client.force_authenticate(user=self.user_a)

        # Create conversation
        create_resp = self.client.post(self.list_url, {}, format="json")
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        conv_id = create_resp.data["id"]
        self.assertEqual(create_resp.data["title"], DEFAULT_CONVERSATION_TITLE)

        # Save user & assistant messages in sequence
        messages_url = reverse("conversation-messages", kwargs={"pk": conv_id})
        m1 = self.client.post(
            messages_url,
            {"role": "user", "content": "First user message"},
            format="json",
        )
        self.assertEqual(m1.status_code, status.HTTP_201_CREATED)

        m2 = self.client.post(
            messages_url,
            {
                "role": "assistant",
                "content": "First assistant reply",
                "provider": "gemini",
                "model_name": "gemini-2.5-flash",
            },
            format="json",
        )
        self.assertEqual(m2.status_code, status.HTTP_201_CREATED)

        m3 = self.client.post(
            messages_url,
            {"role": "user", "content": "Follow-up user message"},
            format="json",
        )
        self.assertEqual(m3.status_code, status.HTTP_201_CREATED)

        # Detail endpoint returns auto-derived title and messages in chronological order
        detail_url = reverse("conversation-detail", kwargs={"pk": conv_id})
        detail_resp = self.client.get(detail_url)
        self.assertEqual(detail_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(detail_resp.data["title"], "First user message")
        contents = [m["content"] for m in detail_resp.data["messages"]]
        self.assertEqual(
            contents,
            [
                "First user message",
                "First assistant reply",
                "Follow-up user message",
            ],
        )

        # List endpoint includes message_count
        list_resp = self.client.get(self.list_url)
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(list_resp.data["count"], 1)
        self.assertEqual(list_resp.data["results"][0]["message_count"], 3)

        # Rename conversation
        rename_resp = self.client.patch(
            detail_url,
            {"title": "Architecture Discussion"},
            format="json",
        )
        self.assertEqual(rename_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(rename_resp.data["title"], "Architecture Discussion")

        # Delete conversation and verify cascading deletion of messages
        delete_resp = self.client.delete(detail_url)
        self.assertEqual(delete_resp.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Conversation.objects.filter(pk=conv_id).exists())
        self.assertEqual(Message.objects.filter(conversation_id=conv_id).count(), 0)

    def test_continue_conversation_with_persisted_multi_turn_history(self):
        self.client.force_authenticate(user=self.user_a)

        first_ai = AIResponse(
            text="Django is a Python web framework.",
            provider="gemini",
            model="gemini-2.5-flash",
        )
        with patch("apps.conversations.services.AIService.generate_reply", return_value=first_ai) as mock_gen:
            resp1 = self.client.post(
                self.send_url,
                {"prompt": "What is Django?"},
                format="json",
            )

        self.assertEqual(resp1.status_code, status.HTTP_201_CREATED)
        conv_id = resp1.data["conversation"]["id"]
        self.assertEqual(resp1.data["user_message"]["role"], "user")
        self.assertEqual(resp1.data["assistant_message"]["role"], "assistant")
        self.assertEqual(resp1.data["assistant_message"]["provider"], "gemini")
        self.assertEqual(mock_gen.call_args.kwargs["history"], [])

        second_ai = AIResponse(
            text="DRF adds serializers and REST views on top of Django.",
            provider="gemini",
            model="gemini-2.5-flash",
        )
        send_by_id_url = reverse("conversation-send-by-id", kwargs={"pk": conv_id})
        with patch("apps.conversations.services.AIService.generate_reply", return_value=second_ai) as mock_gen2:
            resp2 = self.client.post(
                send_by_id_url,
                {"prompt": "What about DRF?"},
                format="json",
            )

        self.assertEqual(resp2.status_code, status.HTTP_201_CREATED)
        passed_history = mock_gen2.call_args.kwargs["history"]
        self.assertEqual(
            passed_history,
            [
                ChatMessage(role="user", content="What is Django?"),
                ChatMessage(role="assistant", content="Django is a Python web framework."),
            ],
        )

        # All 4 messages stored chronologically
        msgs = list(Message.objects.filter(conversation_id=conv_id))
        self.assertEqual(len(msgs), 4)
        self.assertEqual([m.role for m in msgs], ["user", "assistant", "user", "assistant"])

    def test_strict_cross_user_ownership_isolation(self):
        # User A creates a conversation with a private message
        conv_a = Conversation.objects.create(user=self.user_a, title="Alice Secret Chat")
        Message.objects.create(
            conversation=conv_a,
            role=Message.Role.USER,
            content="Alice private message",
        )

        # User B authenticates and tries every operation against User A's conversation ID
        self.client.force_authenticate(user=self.user_b)

        list_resp = self.client.get(self.list_url)
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(list_resp.data["count"], 0)

        detail_url = reverse("conversation-detail", kwargs={"pk": conv_a.id})
        messages_url = reverse("conversation-messages", kwargs={"pk": conv_a.id})
        send_by_id_url = reverse("conversation-send-by-id", kwargs={"pk": conv_a.id})

        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            self.client.patch(detail_url, {"title": "Hijacked"}, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.get(messages_url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            self.client.post(
                messages_url,
                {"role": "user", "content": "Injected"},
                format="json",
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.post(
                send_by_id_url,
                {"prompt": "Hijack prompt"},
                format="json",
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.post(
                self.send_url,
                {"conversation_id": str(conv_a.id), "prompt": "Hijack via body"},
                format="json",
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # Confirm Alice's conversation & message were completely untouched
        conv_a.refresh_from_db()
        self.assertEqual(conv_a.title, "Alice Secret Chat")
        self.assertEqual(Message.objects.filter(conversation=conv_a).count(), 1)

    def test_chronological_ordering_preserved_with_identical_timestamps(self):
        self.client.force_authenticate(user=self.user_a)
        conv = Conversation.objects.create(user=self.user_a, title="Tie-Breaker Test")

        # Assign deliberately descending UUIDs so UUID sorting would reverse order
        descending_ids = [
            uuid.UUID("ffffffff-ffff-4fff-8fff-ffffffffffff"),
            uuid.UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
            uuid.UUID("55555555-5555-4555-8555-555555555555"),
            uuid.UUID("00000000-0000-4000-8000-000000000001"),
        ]
        turns = [
            (Message.Role.USER, "Turn 1 user"),
            (Message.Role.ASSISTANT, "Turn 1 assistant"),
            (Message.Role.USER, "Turn 2 user"),
            (Message.Role.ASSISTANT, "Turn 2 assistant"),
        ]
        for msg_id, (role, content) in zip(descending_ids, turns):
            Message.objects.create(
                id=msg_id,
                conversation=conv,
                role=role,
                content=content,
            )

        # Force identical created_at timestamp across all 4 rows in MySQL
        identical_ts = timezone.now()
        Message.objects.filter(conversation=conv).update(created_at=identical_ts)

        expected_roles = ["user", "assistant", "user", "assistant"]
        expected_contents = [
            "Turn 1 user",
            "Turn 1 assistant",
            "Turn 2 user",
            "Turn 2 assistant",
        ]

        # 1. Default queryset ordering
        db_msgs = list(Message.objects.filter(conversation=conv))
        self.assertEqual([m.sequence for m in db_msgs], [1, 2, 3, 4])
        self.assertEqual([m.role for m in db_msgs], expected_roles)
        self.assertEqual([m.content for m in db_msgs], expected_contents)

        # 2. Conversation detail API
        detail_resp = self.client.get(
            reverse("conversation-detail", kwargs={"pk": conv.id})
        )
        self.assertEqual(detail_resp.status_code, status.HTTP_200_OK)
        self.assertEqual([m["role"] for m in detail_resp.data["messages"]], expected_roles)
        self.assertEqual(
            [m["content"] for m in detail_resp.data["messages"]],
            expected_contents,
        )

        # 3. Conversation messages list API
        msgs_resp = self.client.get(
            reverse("conversation-messages", kwargs={"pk": conv.id})
        )
        self.assertEqual(msgs_resp.status_code, status.HTTP_200_OK)
        self.assertEqual([m["role"] for m in msgs_resp.data], expected_roles)
        self.assertEqual([m["content"] for m in msgs_resp.data], expected_contents)
