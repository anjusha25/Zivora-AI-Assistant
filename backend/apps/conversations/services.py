"""Persistence and orchestration helpers for user-owned conversations."""

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.ai.services import AIService, ChatMessage
from apps.conversations.models import (
    DEFAULT_CONVERSATION_TITLE,
    Conversation,
    Message,
)


def derive_title_from_text(text: str, max_length: int = 60) -> str:
    """Create a concise conversation title from the first user prompt."""
    normalized = " ".join((text or "").split()).strip()
    if not normalized:
        return DEFAULT_CONVERSATION_TITLE
    if len(normalized) <= max_length:
        return normalized
    return f"{normalized[: max_length - 1].rstrip()}…"


def get_user_conversation_or_404(user, conversation_id) -> Conversation:
    """Fetch a conversation strictly scoped to the authenticated owner.

    Always returns 404 (never 403) when an ID does not belong to `user` so
    callers cannot enumerate other users' conversation IDs.
    """
    return get_object_or_404(
        Conversation.objects.filter(user=user),
        pk=conversation_id,
    )


def append_message(
    conversation: Conversation,
    *,
    role: str,
    content: str,
    provider: str = "",
    model_name: str = "",
) -> Message:
    """Persist a message in `conversation` and update conversation metadata."""
    cleaned_content = (content or "").strip()
    if not cleaned_content:
        raise ValueError("Message content cannot be empty.")

    with transaction.atomic():
        message = Message.objects.create(
            conversation=conversation,
            role=role,
            content=cleaned_content,
            provider=(provider or "").strip(),
            model_name=(model_name or "").strip(),
        )

        update_fields = ["updated_at"]
        conversation.updated_at = timezone.now()
        if (
            role == Message.Role.USER
            and conversation.title == DEFAULT_CONVERSATION_TITLE
        ):
            conversation.title = derive_title_from_text(cleaned_content)
            update_fields.append("title")

        conversation.save(update_fields=update_fields)

    return message


def send_message_and_get_reply(
    user,
    *,
    prompt: str,
    conversation_id=None,
    system_instruction: str | None = None,
    ai_service: AIService | None = None,
) -> tuple[Conversation, Message, Message]:
    """Continue or create a conversation, persist user prompt, call Gemini, and persist reply."""
    if conversation_id is not None:
        conversation = get_user_conversation_or_404(user, conversation_id)
    else:
        conversation = Conversation.objects.create(
            user=user,
            title=derive_title_from_text(prompt),
        )

    prior_messages = list(
        Message.objects.filter(conversation=conversation).order_by(
            "created_at", "sequence", "id"
        )
    )
    history = [
        ChatMessage(role=msg.role, content=msg.content)
        for msg in prior_messages
    ]

    user_message = append_message(
        conversation,
        role=Message.Role.USER,
        content=prompt,
    )

    service = ai_service or AIService()
    ai_response = service.generate_reply(
        prompt,
        history=history,
        system_instruction=system_instruction,
    )

    assistant_message = append_message(
        conversation,
        role=Message.Role.ASSISTANT,
        content=ai_response.text,
        provider=ai_response.provider,
        model_name=ai_response.model,
    )

    return conversation, user_message, assistant_message
