"""Consistent, safe JSON exception handling for ZIVORA REST APIs.

Ensures every API error returns a predictable JSON envelope (`error`, `code`,
and optional `details` / `retry_after`) without leaking stack traces, SQL
statements, passwords, or Gemini API keys.
"""

import logging

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

logger = logging.getLogger(__name__)


def _extract_detail(data, fallback: str) -> str:
    if isinstance(data, dict) and "detail" in data:
        return str(data["detail"])
    if isinstance(data, list) and data:
        return str(data[0])
    return fallback


def zivora_exception_handler(exc, context):
    """Normalize DRF and unhandled server errors into consistent JSON responses."""
    response = drf_exception_handler(exc, context)

    if response is None:
        view = context.get("view")
        view_name = view.__class__.__name__ if view is not None else "unknown"
        logger.error(
            "Unhandled API exception in %s (error_type=%s)",
            view_name,
            type(exc).__name__,
        )
        return Response(
            {
                "error": "An internal server error occurred.",
                "code": "internal_server_error",
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    if isinstance(exc, exceptions.ValidationError):
        return Response(
            {
                "error": "Invalid request data.",
                "code": "validation_error",
                "details": response.data,
            },
            status=response.status_code,
        )

    if isinstance(exc, exceptions.Throttled):
        payload = {
            "error": "Too many requests. Please try again shortly.",
            "code": "rate_limit_exceeded",
        }
        if exc.wait is not None:
            payload["retry_after"] = int(exc.wait)
        return Response(payload, status=status.HTTP_429_TOO_MANY_REQUESTS)

    if isinstance(exc, (exceptions.NotAuthenticated, exceptions.AuthenticationFailed)):
        return Response(
            {
                "error": _extract_detail(response.data, "Authentication credentials were invalid or missing."),
                "code": "authentication_error",
            },
            status=response.status_code,
        )

    if isinstance(exc, (exceptions.PermissionDenied, DjangoPermissionDenied)):
        return Response(
            {
                "error": _extract_detail(response.data, "You do not have permission to perform this action."),
                "code": "permission_denied",
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    if isinstance(exc, (exceptions.NotFound, Http404)):
        return Response(
            {
                "error": "Resource not found.",
                "code": "not_found",
            },
            status=status.HTTP_404_NOT_FOUND,
        )

    if isinstance(exc, exceptions.MethodNotAllowed):
        return Response(
            {
                "error": _extract_detail(response.data, "Method not allowed."),
                "code": "method_not_allowed",
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    return Response(
        {
            "error": _extract_detail(response.data, "Request could not be processed."),
            "code": "api_error",
        },
        status=response.status_code,
    )
