"""Project-level API views (database health and readiness)."""

from django.conf import settings
from django.db import DatabaseError, connection
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthCheckView(APIView):
    """Verify application and mandatory MySQL database connectivity."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
                cursor.execute("SELECT VERSION()")
                version_row = cursor.fetchone()
                server_version = version_row[0] if version_row else None
        except DatabaseError:
            return Response(
                {
                    "status": "error",
                    "database": {
                        "status": "unavailable",
                        "engine": connection.vendor,
                    },
                    "timezone": settings.TIME_ZONE,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "status": "ok",
                "database": {
                    "status": "connected",
                    "engine": connection.vendor,
                    "version": server_version,
                },
                "timezone": settings.TIME_ZONE,
            },
            status=status.HTTP_200_OK,
        )
