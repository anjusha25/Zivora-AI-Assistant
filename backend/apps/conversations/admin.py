"""Admin registrations for Conversations and Messages."""

from django.contrib import admin

from apps.conversations.models import Conversation, Message


@admin.register(Conversation)
class ConversationAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "title", "created_at", "updated_at")
    list_filter = ("created_at", "updated_at")
    search_fields = ("id", "user__username", "title")
    readonly_fields = ("id", "created_at", "updated_at")
    ordering = ("-updated_at",)


@admin.register(Message)
class MessageAdmin(admin.ModelAdmin):
    list_display = ("id", "conversation", "sequence", "role", "provider", "model_name", "created_at")
    list_filter = ("role", "provider", "created_at")
    search_fields = ("id", "conversation__id")
    readonly_fields = ("id", "sequence", "created_at")
    ordering = ("created_at", "sequence", "id")
