"""Conversations and Messages URL patterns mounted at /api/conversations/."""

from django.urls import path

from apps.conversations.views import (
    ConversationDetailView,
    ConversationListCreateView,
    ConversationMessageListCreateView,
    ConversationSendReplyView,
)

urlpatterns = [
    path("", ConversationListCreateView.as_view(), name="conversation-list"),
    path("send/", ConversationSendReplyView.as_view(), name="conversation-send"),
    path("<uuid:pk>/", ConversationDetailView.as_view(), name="conversation-detail"),
    path(
        "<uuid:pk>/messages/",
        ConversationMessageListCreateView.as_view(),
        name="conversation-messages",
    ),
    path(
        "<uuid:pk>/send/",
        ConversationSendReplyView.as_view(),
        name="conversation-send-by-id",
    ),
]
