"""Accounts and JWT authentication URL patterns mounted at /api/accounts/."""

from django.urls import path

from apps.accounts.views import (
    CurrentUserView,
    LoginView,
    LogoutView,
    RegisterView,
    ThrottledTokenRefreshView,
    ThrottledTokenVerifyView,
)

urlpatterns = [
    path("register/", RegisterView.as_view(), name="account-register"),
    path("login/", LoginView.as_view(), name="account-login"),
    path("token/", LoginView.as_view(), name="token-obtain-pair"),
    path("token/refresh/", ThrottledTokenRefreshView.as_view(), name="token-refresh"),
    path("token/verify/", ThrottledTokenVerifyView.as_view(), name="token-verify"),
    path("logout/", LogoutView.as_view(), name="account-logout"),
    path("me/", CurrentUserView.as_view(), name="account-me"),
]
