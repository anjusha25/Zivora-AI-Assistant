"""AI URL patterns mounted at /api/ai/."""

from django.urls import path

from apps.ai.views import GenerateReplyView

urlpatterns = [
    path("generate/", GenerateReplyView.as_view(), name="ai-generate"),
]
