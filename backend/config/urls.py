"""Root URL configuration for ZIVORA backend."""

from django.contrib import admin
from django.urls import include, path

from config.views import HealthCheckView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", HealthCheckView.as_view(), name="health-check"),
    path("api/accounts/", include("apps.accounts.urls")),
    path("api/conversations/", include("apps.conversations.urls")),
    path("api/ai/", include("apps.ai.urls")),
]
