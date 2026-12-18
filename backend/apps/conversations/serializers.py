"""DRF serializers for persistent Conversations and Messages."""

from rest_framework import serializers

from apps.conversations.models import (
    DEFAULT_CONVERSATION_TITLE,
    Conversation,
    Message,
)


class MessageSerializer(serializers.ModelSerializer):
    """Read serializer for a persisted chronological Message."""

    conversation_id = serializers.UUIDField(read_only=True)

    class Meta:
        model = Message
        fields = (
            "id",
            "conversation_id",
            "role",
            "content",
            "provider",
            "model_name",
            "created_at",
        )
        read_only_fields = fields


class CreateMessageSerializer(serializers.Serializer):
    """Write serializer for saving a user, assistant, or system message."""

    role = serializers.ChoiceField(choices=Message.Role.choices)
    content = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        max_length=32000,
    )
    provider = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=32,
    )
    model_name = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=100,
    )


class ConversationListSerializer(serializers.ModelSerializer):
    """Compact conversation summary for history listing."""

    message_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Conversation
        fields = (
            "id",
            "title",
            "message_count",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class ConversationDetailSerializer(serializers.ModelSerializer):
    """Full conversation payload including chronologically ordered messages."""

    messages = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = (
            "id",
            "title",
            "created_at",
            "updated_at",
            "messages",
        )
        read_only_fields = fields

    def get_messages(self, obj):
        # Message.Meta.ordering is ["created_at", "sequence", "id"], so calling
        # .all() preserves the prefetched queryset without issuing an extra SQL query.
        return MessageSerializer(obj.messages.all(), many=True).data


class ConversationCreateSerializer(serializers.ModelSerializer):
    """Serializer for creating a new conversation."""

    title = serializers.CharField(
        required=False,
        allow_blank=True,
        trim_whitespace=True,
        max_length=255,
    )

    class Meta:
        model = Conversation
        fields = ("id", "title", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")

    def validate_title(self, value):
        cleaned = (value or "").strip()
        return cleaned or DEFAULT_CONVERSATION_TITLE


class ConversationRenameSerializer(serializers.ModelSerializer):
    """Serializer for renaming an existing conversation."""

    title = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        max_length=255,
    )

    class Meta:
        model = Conversation
        fields = ("id", "title", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")


class SendMessageRequestSerializer(serializers.Serializer):
    """Payload for persisting a user prompt and generating a Gemini reply."""

    conversation_id = serializers.UUIDField(required=False, allow_null=True)
    prompt = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        max_length=16000,
    )
    system_instruction = serializers.CharField(
        required=False,
        allow_blank=True,
        allow_null=True,
        trim_whitespace=True,
        max_length=4000,
    )
