"""Protected DRF API views for ZIVORA AI prompt generation."""

from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ai.serializers import GenerateReplyRequestSerializer
from apps.ai.services import AIProviderError, AIService
from config.throttling import AIChatRateThrottle


class GenerateReplyView(APIView):
    """Submit a user prompt (and optional history) to the backend AI service."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [AIChatRateThrottle]

    def post(self, request):
        serializer = GenerateReplyRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data
        service = AIService()
        try:
            result = service.generate_reply(
                data["prompt"],
                history=data.get("history"),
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
                "reply": result.text,
                "provider": result.provider,
                "model": result.model,
                "usage": result.usage,
            },
            status=status.HTTP_200_OK,
        )
