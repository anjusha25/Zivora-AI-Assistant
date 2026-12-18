"""Authenticated, ownership-scoped DRF views for Conversations and Messages."""

from django.db.models import Count
from rest_framework import generics, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ai.services import AIProviderError
from apps.conversations.models import Conversation, Message
from apps.conversations.serializers import (
    ConversationCreateSerializer,
    ConversationDetailSerializer,
    ConversationListSerializer,
    ConversationRenameSerializer,
    CreateMessageSerializer,
    MessageSerializer,
    SendMessageRequestSerializer,
)
from apps.conversations.services import (
    append_message,
    get_user_conversation_or_404,
    send_message_and_get_reply,
)
from config.throttling import AIChatRateThrottle


class ConversationListCreateView(generics.ListCreateAPIView):
    """List authenticated user's conversations or create a new conversation."""

    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return (
            Conversation.objects.filter(user=self.request.user)
            .annotate(message_count=Count("messages"))
            .order_by("-updated_at", "-created_at")
        )

    def get_serializer_class(self):
        if self.request.method == "POST":
            return ConversationCreateSerializer
        return ConversationListSerializer

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class ConversationDetailView(generics.RetrieveUpdateDestroyAPIView):
    """Retrieve (with chronological messages), rename, or delete a user's conversation."""

    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return Conversation.objects.filter(user=self.request.user).prefetch_related(
            "messages"
        )

    def get_serializer_class(self):
        if self.request.method in ("PUT", "PATCH"):
            return ConversationRenameSerializer
        return ConversationDetailSerializer


class ConversationMessageListCreateView(APIView):
    """List chronological messages or append a new message in a user's conversation."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        conversation = get_user_conversation_or_404(request.user, pk)
        messages = Message.objects.filter(conversation=conversation).order_by(
            "created_at", "sequence", "id"
        )
        return Response(
            MessageSerializer(messages, many=True).data,
            status=status.HTTP_200_OK,
        )

    def post(self, request, pk):
        conversation = get_user_conversation_or_404(request.user, pk)
        serializer = CreateMessageSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data
        message = append_message(
            conversation,
            role=data["role"],
            content=data["content"],
            provider=data.get("provider", ""),
            model_name=data.get("model_name", ""),
        )
        return Response(
            MessageSerializer(message).data,
            status=status.HTTP_201_CREATED,
        )


class ConversationSendReplyView(APIView):
    """Save a user prompt, invoke Gemini with persisted history, and save the reply."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [AIChatRateThrottle]

    def post(self, request, pk=None):
        serializer = SendMessageRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        target_conversation_id = pk or data.get("conversation_id")

        try:
            conversation, user_message, assistant_message = send_message_and_get_reply(
                request.user,
                prompt=data["prompt"],
                conversation_id=target_conversation_id,
                system_instruction=data.get("system_instruction") or None,
            )
        except AIProviderError as exc:
            return Response(
                {
                    "error": str(exc),
                    "code": exc.code,
                },
                status=exc.http_status,
            )

        return Response(
            {
                "conversation": {
                    "id": str(conversation.id),
                    "title": conversation.title,
                    "created_at": conversation.created_at,
                    "updated_at": conversation.updated_at,
                },
                "user_message": MessageSerializer(user_message).data,
                "assistant_message": MessageSerializer(assistant_message).data,
            },
            status=status.HTTP_201_CREATED,
        )
