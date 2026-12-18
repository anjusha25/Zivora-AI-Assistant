"""Phase 2 automated tests for ZIVORA backend foundation, MySQL config, CORS, and JWT auth."""

import importlib.util
from io import StringIO
from unittest.mock import MagicMock, patch

import MySQLdb
from django.conf import settings
from django.core.cache import cache
from django.core.management import call_command
from django.db import OperationalError, connection
from django.http import Http404
from django.test import SimpleTestCase, override_settings
from django.urls import resolve, reverse
from rest_framework import exceptions as drf_exceptions
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.views import LoginView
from config.checks import check_mysql_database_configuration
from config.exceptions import zivora_exception_handler
from config.throttling import AIChatRateThrottle, AuthRateThrottle


class ConfigurationTests(SimpleTestCase):
    """Offline tests verifying Phase 2 architecture and security invariants."""

    def test_mysql_is_mandatory_primary_database(self):
        default_db = settings.DATABASES["default"]
        self.assertEqual(default_db["ENGINE"], "django.db.backends.mysql")
        self.assertNotIn("sqlite", default_db["ENGINE"].lower())
        self.assertNotIn("postgres", default_db["ENGINE"].lower())
        self.assertEqual(default_db["OPTIONS"].get("charset"), "utf8mb4")
        self.assertIn(
            "STRICT_TRANS_TABLES",
            default_db["OPTIONS"].get("init_command", ""),
        )
        self.assertTrue(default_db.get("CONN_HEALTH_CHECKS"))

    def test_pymysql_shim_is_active(self):
        self.assertEqual(MySQLdb.__name__, "pymysql")
        self.assertGreaterEqual(MySQLdb.version_info, (1, 4, 3))

    def test_timezone_is_asia_kolkata_with_tz_enabled(self):
        self.assertEqual(settings.TIME_ZONE, "Asia/Kolkata")
        self.assertTrue(settings.USE_TZ)

    def test_drf_and_jwt_defaults(self):
        self.assertIn(
            "rest_framework_simplejwt.authentication.JWTAuthentication",
            settings.REST_FRAMEWORK["DEFAULT_AUTHENTICATION_CLASSES"],
        )
        self.assertIn(
            "rest_framework.permissions.IsAuthenticated",
            settings.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"],
        )
        self.assertIn(
            "rest_framework_simplejwt.token_blacklist",
            settings.INSTALLED_APPS,
        )
        self.assertEqual(settings.SIMPLE_JWT["AUTH_HEADER_TYPES"], ("Bearer",))
        self.assertTrue(settings.SIMPLE_JWT["ROTATE_REFRESH_TOKENS"])
        self.assertTrue(settings.SIMPLE_JWT["BLACKLIST_AFTER_ROTATION"])

    def test_cors_configuration(self):
        self.assertIn("corsheaders", settings.INSTALLED_APPS)
        self.assertIn(
            "corsheaders.middleware.CorsMiddleware",
            settings.MIDDLEWARE,
        )
        self.assertTrue(len(settings.CORS_ALLOWED_ORIGINS) >= 1)
        self.assertFalse(settings.CORS_ALLOW_CREDENTIALS)

    def test_system_check_rejects_sqlite_fallback(self):
        sqlite_db = {
            "default": {
                "ENGINE": "django.db.backends.sqlite3",
                "NAME": ":memory:",
            }
        }
        with override_settings(DATABASES=sqlite_db):
            issues = check_mysql_database_configuration(None)
            issue_ids = {issue.id for issue in issues}
            self.assertIn("zivora.E001", issue_ids)

    def test_gemini_sdk_present_and_openai_absent(self):
        self.assertIsNotNone(importlib.util.find_spec("google.genai"))
        self.assertIsNone(importlib.util.find_spec("openai"))


class HealthCheckAndSecurityUnitTests(SimpleTestCase):
    """Offline API tests for /api/health/, CORS headers, and deny-by-default auth."""

    def _mock_healthy_connection(self, fetchone_values):
        mock_conn = MagicMock()
        mock_conn.vendor = "mysql"
        mock_cursor = MagicMock()
        mock_cursor.fetchone.side_effect = list(fetchone_values)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor
        mock_conn.cursor.return_value.__exit__.return_value = False
        return mock_conn

    def test_health_endpoint_returns_200_when_mysql_responds(self):
        mock_conn = self._mock_healthy_connection([(1,), ("8.0.46",)])
        with patch("config.views.connection", mock_conn):
            response = self.client.get(reverse("health-check"))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["status"], "ok")
        self.assertEqual(response.data["database"]["status"], "connected")
        self.assertEqual(response.data["database"]["engine"], "mysql")
        self.assertEqual(response.data["database"]["version"], "8.0.46")
        self.assertEqual(response.data["timezone"], "Asia/Kolkata")

    def test_health_endpoint_returns_503_when_mysql_unavailable(self):
        mock_conn = MagicMock()
        mock_conn.vendor = "mysql"
        mock_conn.cursor.side_effect = OperationalError(
            "Access denied for user 'secret_user'"
        )
        with patch("config.views.connection", mock_conn):
            response = self.client.get(reverse("health-check"))

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(response.data["status"], "error")
        self.assertEqual(response.data["database"]["status"], "unavailable")
        self.assertNotIn("secret_user", str(response.data))

    def test_protected_me_endpoint_rejects_unauthenticated_request(self):
        response = self.client.get(reverse("account-me"))
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(response.data["code"], "authentication_error")
        self.assertIn("error", response.data)

    def test_cors_allows_configured_origin_and_blocks_unknown_origin(self):
        mock_conn = self._mock_healthy_connection(
            [(1,), ("8.0.46",), (1,), ("8.0.46",)]
        )
        allowed_origin = settings.CORS_ALLOWED_ORIGINS[0]
        with patch("config.views.connection", mock_conn):
            allowed_resp = self.client.get(
                reverse("health-check"),
                HTTP_ORIGIN=allowed_origin,
            )
            disallowed_resp = self.client.get(
                reverse("health-check"),
                HTTP_ORIGIN="https://unauthorized.example.com",
            )

        self.assertEqual(
            allowed_resp.headers.get("Access-Control-Allow-Origin"),
            allowed_origin,
        )
        self.assertIsNone(disallowed_resp.headers.get("Access-Control-Allow-Origin"))


class APIConsistencyAndThrottlingUnitTests(SimpleTestCase):
    """Offline tests for consistent JSON exception envelopes and DRF rate limiting."""

    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()

    def test_exception_handler_formats_all_error_types_safely(self):
        # 400 ValidationError
        val_resp = zivora_exception_handler(
            drf_exceptions.ValidationError({"username": ["This field is required."]}),
            {"view": None},
        )
        self.assertEqual(val_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(val_resp.data["code"], "validation_error")
        self.assertIn("username", val_resp.data["details"])

        # 401 NotAuthenticated
        auth_resp = zivora_exception_handler(
            drf_exceptions.NotAuthenticated(),
            {"view": None},
        )
        self.assertEqual(auth_resp.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(auth_resp.data["code"], "authentication_error")

        # 404 Http404
        not_found_resp = zivora_exception_handler(Http404("hidden"), {"view": None})
        self.assertEqual(not_found_resp.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(not_found_resp.data["code"], "not_found")

        # 429 Throttled
        throttled_resp = zivora_exception_handler(
            drf_exceptions.Throttled(wait=42),
            {"view": None},
        )
        self.assertEqual(throttled_resp.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertEqual(throttled_resp.data["code"], "rate_limit_exceeded")
        self.assertEqual(throttled_resp.data["retry_after"], 42)

        # 500 Unhandled exception must never leak internal details
        with self.assertLogs("config.exceptions", level="ERROR"):
            server_resp = zivora_exception_handler(
                RuntimeError("SENSITIVE_DB_SECRET_STRING"),
                {"view": None},
            )
        self.assertEqual(server_resp.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        self.assertEqual(server_resp.data["code"], "internal_server_error")
        self.assertNotIn("SENSITIVE_DB_SECRET_STRING", str(server_resp.data))

    def test_login_and_token_routes_use_auth_rate_throttle(self):
        self.assertEqual(resolve(reverse("account-login")).func.view_class, LoginView)
        self.assertEqual(resolve(reverse("token-obtain-pair")).func.view_class, LoginView)
        self.assertIn(AuthRateThrottle, LoginView.throttle_classes)
        self.assertEqual(AuthRateThrottle.scope, "auth")
        self.assertEqual(AIChatRateThrottle.scope, "ai_chat")

    def test_private_account_endpoints_reject_unauthenticated_requests(self):
        for method, url in (
            ("get", reverse("account-me")),
            ("patch", reverse("account-me")),
            ("post", reverse("account-logout")),
        ):
            resp = getattr(self.client, method)(
                url,
                data={},
                content_type="application/json",
            )
            self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)
            self.assertEqual(resp.data["code"], "authentication_error")

    def test_auth_throttle_blocks_excessive_requests_with_429_json(self):
        tight_rf = {
            **settings.REST_FRAMEWORK,
            "DEFAULT_THROTTLE_RATES": {
                **settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"],
                "auth": "2/minute",
            },
        }
        with override_settings(REST_FRAMEWORK=tight_rf):
            url = reverse("account-login")
            # First two invalid payloads fail with 400 validation_error
            r1 = self.client.post(url, {}, content_type="application/json")
            r2 = self.client.post(url, {}, content_type="application/json")
            # Third request hits AuthRateThrottle -> 429
            r3 = self.client.post(url, {}, content_type="application/json")

        self.assertEqual(r1.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(r2.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(r3.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertEqual(r3.data["code"], "rate_limit_exceeded")


class LiveMySQLDatabaseTests(APITestCase):
    """Live MySQL 8.0 CE integration tests (requires configured MySQL server in backend/.env)."""

    def test_live_mysql_connection_and_version(self):
        self.assertEqual(connection.vendor, "mysql")
        self.assertGreaterEqual(connection.mysql_version, (8, 0, 11))

    def test_live_health_endpoint_connects_to_mysql(self):
        response = self.client.get(reverse("health-check"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["status"], "ok")
        self.assertEqual(response.data["database"]["engine"], "mysql")
        self.assertTrue(response.data["database"]["version"].startswith("8.0"))

    def test_check_db_management_command(self):
        out = StringIO()
        call_command("check_db", stdout=out)
        output = out.getvalue()
        self.assertIn("MySQL connection OK", output)
        self.assertIn("Asia/Kolkata", output)


class AccountsJWTIntegrationTests(APITestCase):
    """End-to-end registration, JWT login, profile access, refresh, verify, and logout tests."""

    def setUp(self):
        cache.clear()
        self.register_url = reverse("account-register")
        self.login_url = reverse("account-login")
        self.token_url = reverse("token-obtain-pair")
        self.refresh_url = reverse("token-refresh")
        self.verify_url = reverse("token-verify")
        self.logout_url = reverse("account-logout")
        self.me_url = reverse("account-me")
        self.valid_payload = {
            "username": "zivora_tester",
            "email": "tester@zivora.local",
            "first_name": "Zivora",
            "last_name": "Tester",
            "password": "StrongPassword#2026!",
            "password_confirm": "StrongPassword#2026!",
        }

    def tearDown(self):
        cache.clear()

    def test_full_jwt_authentication_lifecycle(self):
        # 1. Register user
        reg_resp = self.client.post(self.register_url, self.valid_payload, format="json")
        self.assertEqual(reg_resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(reg_resp.data["user"]["username"], "zivora_tester")

        # 2. Login via /api/accounts/login/ returning access, refresh, and user profile
        token_resp = self.client.post(
            self.login_url,
            {
                "username": self.valid_payload["username"],
                "password": self.valid_payload["password"],
            },
            format="json",
        )
        self.assertEqual(token_resp.status_code, status.HTTP_200_OK)
        access_token = token_resp.data["access"]
        refresh_token = token_resp.data["refresh"]
        self.assertEqual(token_resp.data["user"]["username"], "zivora_tester")

        # 3. Verify access token
        verify_resp = self.client.post(
            self.verify_url,
            {"token": access_token},
            format="json",
        )
        self.assertEqual(verify_resp.status_code, status.HTTP_200_OK)

        # 4. Access & update protected /api/accounts/me/ with Bearer token
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access_token}")
        me_resp = self.client.get(self.me_url)
        self.assertEqual(me_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(me_resp.data["username"], "zivora_tester")
        self.assertEqual(me_resp.data["email"], "tester@zivora.local")

        patch_resp = self.client.patch(
            self.me_url,
            {"first_name": "Updated"},
            format="json",
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_resp.data["first_name"], "Updated")

        # 5. Refresh token (rotation enabled -> returns new access + new refresh)
        refresh_resp = self.client.post(
            self.refresh_url,
            {"refresh": refresh_token},
            format="json",
        )
        self.assertEqual(refresh_resp.status_code, status.HTTP_200_OK)
        new_access = refresh_resp.data["access"]
        new_refresh = refresh_resp.data["refresh"]
        self.assertNotEqual(new_refresh, refresh_token)

        # 6. Logout blacklists the active refresh token
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {new_access}")
        logout_resp = self.client.post(
            self.logout_url,
            {"refresh": new_refresh},
            format="json",
        )
        self.assertEqual(logout_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(logout_resp.data["detail"], "Successfully logged out.")

        # 7. Blacklisted refresh token can no longer be used
        reuse_resp = self.client.post(
            self.refresh_url,
            {"refresh": new_refresh},
            format="json",
        )
        self.assertEqual(reuse_resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_register_validation_errors(self):
        # Mismatched passwords
        bad_payload = {**self.valid_payload, "password_confirm": "DifferentPass#2026!"}
        resp = self.client.post(self.register_url, bad_payload, format="json")
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data["code"], "validation_error")
        self.assertIn("password_confirm", resp.data["details"])

        # Weak password
        weak_payload = {
            **self.valid_payload,
            "password": "123",
            "password_confirm": "123",
        }
        weak_resp = self.client.post(self.register_url, weak_payload, format="json")
        self.assertEqual(weak_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(weak_resp.data["code"], "validation_error")
