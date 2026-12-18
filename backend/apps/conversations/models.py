"""Persistent Conversation and Message models stored in MySQL 8.0 CE."""

import uuid

from django.conf import settings
from django.db import models, transaction

DEFAULT_CONVERSATION_TITLE = "New Conversation"


class Conversation(models.Model):
    """A user-owned multi-turn AI conversation thread."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="conversations",
    )
    title = models.CharField(
        max_length=255,
        default=DEFAULT_CONVERSATION_TITLE,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-created_at"]
        indexes = [
            models.Index(
                fields=["user", "-updated_at"],
                name="conv_user_updated_idx",
            ),
            models.Index(
                fields=["user", "-created_at"],
                name="conv_user_created_idx",
            ),
        ]

    def __str__(self) -> str:
        # Avoid exposing private titles or user data in logs.
        return f"Conversation({self.pk})"


class Message(models.Model):
    """A single chronological message belonging to a Conversation."""

    class Role(models.TextChoices):
        USER = "user", "User"
        ASSISTANT = "assistant", "Assistant"
        SYSTEM = "system", "System"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name="messages",
    )
    sequence = models.PositiveIntegerField(default=0, editable=False)
    role = models.CharField(
        max_length=16,
        choices=Role.choices,
    )
    content = models.TextField()
    provider = models.CharField(max_length=32, blank=True, default="")
    model_name = models.CharField(max_length=100, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "sequence", "id"]
        indexes = [
            models.Index(
                fields=["conversation", "created_at"],
                name="msg_conv_created_idx",
            ),
            models.Index(
                fields=["conversation", "created_at", "sequence"],
                name="msg_conv_created_seq_idx",
            ),
            models.Index(
                fields=["conversation", "sequence"],
                name="msg_conv_seq_idx",
            ),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding and not self.sequence and self.conversation_id:
            with transaction.atomic():
                # Lock parent conversation row so concurrent inserts receive
                # strictly monotonic per-conversation sequence numbers.
                Conversation.objects.select_for_update().filter(
                    pk=self.conversation_id
                ).exists()
                max_seq = (
                    Message.objects.filter(conversation_id=self.conversation_id)
                    .aggregate(max_seq=models.Max("sequence"))
                    .get("max_seq")
                    or 0
                )
                self.sequence = max_seq + 1
                super().save(*args, **kwargs)
            return
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        # Never expose private message contents in string representations or logs.
        return f"Message({self.pk}, role={self.role})"
