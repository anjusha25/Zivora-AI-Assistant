"""Serializers for ZIVORA AI prompt submission and multi-turn history."""

from rest_framework import serializers


class HistoryMessageSerializer(serializers.Serializer):
    """Single message turn in a multi-turn conversation history."""

    role = serializers.ChoiceField(choices=("user", "assistant", "system"))
    content = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        max_length=16000,
    )


class GenerateReplyRequestSerializer(serializers.Serializer):
    """Validated payload for submitting a prompt to the backend AI service."""

    prompt = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        max_length=16000,
    )
    history = HistoryMessageSerializer(
        many=True,
        required=False,
        default=list,
        max_length=50,
    )
    system_instruction = serializers.CharField(
        required=False,
        allow_blank=True,
        allow_null=True,
        trim_whitespace=True,
        max_length=4000,
    )
