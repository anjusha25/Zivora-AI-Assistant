# ZIVORA – Project Architecture

This document defines the architecture, boundaries, data flow, and security principles of the ZIVORA application.

## 1. System Overview

ZIVORA follows a strict client-server separation:

```text
React Frontend (Vite)
       |
       | HTTPS / REST API (JSON + Bearer JWT)
       |
Django REST Framework (backend/)
       |
       +---- MySQL 8.0 CE (Primary Relational Store)
       |
       +---- AI Service Layer (backend/apps/ai/services/)
                    |
                    v
               Google Gemini API (google-genai SDK)
```

Key architectural invariants:

- **No direct browser-to-AI calls:** React communicates solely with the Django REST API.
- **Google Gemini only:** The official `google-genai` Python SDK is the sole AI provider integration. OpenAI APIs, SDKs, wrappers, and fallbacks are explicitly prohibited.
- **MySQL 8.0 CE only:** MySQL 8.0 Community Edition (`>= 8.0.11`) is the sole relational database backend. SQLite and PostgreSQL are never used as fallbacks.

---

## 2. Frontend Architecture (`frontend/`)

Built with React, Vite, JavaScript, HTML, and CSS, organized for clear separation of concerns:

| Directory / File | Responsibility |
| :--- | :--- |
| `public/` | Static assets served directly without bundling |
| `src/assets/` | Imported media, icons, and brand assets |
| `src/components/` | Reusable presentational and interactive UI components |
| `src/pages/` | Top-level route views (e.g., Auth, Chat workspace) |
| `src/layouts/` | Shared page shells (sidebar, header, split-pane layout) |
| `src/services/` | Centralized HTTP client & domain API modules communicating with Django DRF |
| `src/hooks/` | Reusable stateful React hooks (auth, conversations, chat actions) |
| `src/context/` | Cross-cutting React Context providers (e.g., AuthContext) |
| `src/styles/` | Global stylesheets, design tokens, and layout CSS |
| `src/utils/` | Pure helper functions (formatting, validation, error normalization) |
| `src/App.jsx` | Root component and route shell |
| `src/main.jsx` | React DOM bootstrap entrypoint |

Frontend constraints & Phase 7 integration:

- Reads only public client config (`VITE_API_BASE_URL`, defaulting to `/api`) from Vite environment variables.
- Never stores or bundles `GEMINI_API_KEY`, database credentials, or backend secrets.
- Centralizes all HTTP traffic in `src/services/apiClient.js` (`authService.js`, `chatService.js`, `tokenStorage.js`) with single-flight automatic JWT refresh on `401` and normalized `ApiError` handling.
- Manages session restoration, expired-token handling, and dark/light theme in `src/context/AuthContext.jsx`.
- Prevents duplicate message submissions via synchronous `isSendingRef` + React state guards in `src/hooks/useChatWorkspace.js`.
- Uses Vite's dev proxy (`/api` -> `http://127.0.0.1:8000`) or `VITE_API_BASE_URL` for backend communication.
- Uses npm `overrides` (`"rollup": "npm:@rollup/wasm-node@^4.34.0"`) so Vite builds and dev bundling run on Rollup's official WebAssembly package without unsigned native `.node` addons under Windows Application Control.

---

## 3. Backend Architecture (`backend/`)

Built with Django and Django REST Framework, separated into project configuration (`config/`) and domain applications (`apps/`):

| Module | Responsibility |
| :--- | :--- |
| `config/` | Environment-driven Django settings (`settings.py`), root URL routing (`urls.py`), ASGI/WSGI entrypoints |
| `apps/accounts/` | User registration, login, profile endpoints, and JWT token lifecycle management |
| `apps/conversations/` | Conversation threads, message history models, serializers, and user-scoped CRUD APIs |
| `apps/ai/` | AI orchestration endpoints, prompt/response validation, and error translation |
| `apps/ai/services/` | Dedicated AI service layer encapsulating all Google Gemini (`google-genai`) client setup, model calls, and exception mapping |

Separation of concerns inside the backend:

- **Views / ViewSets:** Handle HTTP parsing, permissions, throttling/validation, and response serialization only.
- **Serializers:** Validate incoming payloads and shape outgoing JSON contracts.
- **Services (`apps/ai/services/`):** Encapsulate external AI API interactions so views never call `google-genai` directly and unit tests can cleanly mock the service boundary.

---

## 4. MySQL 8.0 CE Integration

- Configured in `backend/config/settings.py` using Django's built-in `django.db.backends.mysql` engine backed by the pure-Python `PyMySQL` driver (`PyMySQL>=1.1.1,<2.0`) and `cryptography>=44.0` (required for MySQL 8.0 `caching_sha2_password` authentication).
- `backend/config/__init__.py` registers the MySQLdb compatibility shim via `pymysql.install_as_MySQLdb()`, allowing Django's native MySQL backend to operate without unsigned C-extension binaries under Windows Application Control.
- Timezone is configured as `Asia/Kolkata` with `USE_TZ = True`.
- Custom Django system checks in `backend/config/checks.py` (`zivora.E001`–`E003`) enforce MySQL-only configuration, `utf8mb4`, and `STRICT_TRANS_TABLES`.
- Database connectivity is verified via `GET /api/health/` and `python manage.py check_db`.
- All connection parameters are loaded exclusively from environment variables:
  - `DATABASE_NAME`
  - `DATABASE_USER`
  - `DATABASE_PASSWORD`
  - `DATABASE_HOST`
  - `DATABASE_PORT` (default `3306`)
- MySQL options enforce data integrity and full Unicode support:
  - `charset`: `utf8mb4` (required for full 4-byte UTF-8 characters including emojis and multilingual chat content).
  - `init_command`: `SET sql_mode='STRICT_TRANS_TABLES'` (prevents silent truncation or coercion of invalid values).
- Schema evolution is managed strictly via Django migrations (`makemigrations` / `migrate`).
- No silent fallback to SQLite is permitted in settings or test configurations.

---

## 5. Authentication Architecture

- Powered by Django's built-in authentication system paired with `djangorestframework-simplejwt` and `rest_framework_simplejwt.token_blacklist`.
- Default DRF settings enforce `JWTAuthentication` and `IsAuthenticated` globally so new endpoints are protected by default unless explicitly marked public (such as health, registration, and token obtain/refresh/verify).
- Phase 2 implemented endpoints:
  - `GET /api/health/` — Public database & timezone readiness check.
  - `POST /api/accounts/register/` — User registration with Django password validators.
  - `POST /api/accounts/token/` — JWT login returning `access` and `refresh` tokens.
  - `POST /api/accounts/token/refresh/` — Rotates refresh token and issues new access token.
  - `POST /api/accounts/token/verify/` — Validates token authenticity.
  - `POST /api/accounts/logout/` — Blacklists refresh token on logout.
  - `GET /api/accounts/me/` — Returns authenticated user profile.
- Token flow:
  1. User authenticates via `/api/accounts/...` and receives short-lived `access` (30 min default) and longer-lived `refresh` (7 day default) JWT tokens.
  2. Frontend attaches `Authorization: Bearer <access_token>` on protected API requests.
  3. Expired access tokens are refreshed via the refresh endpoint; invalid or expired refresh tokens trigger re-authentication.
- Every conversation and message query will be strictly scoped to `request.user` to prevent cross-user data access (IDOR).

---

## 6. Gemini Integration Architecture

- **Provider:** Google Gemini API via the official `google-genai` Python SDK (`google-genai 1.75.0`). Gemini is the sole implemented provider.
- **Key Management:** API key obtained from Google AI Studio and supplied via `GEMINI_API_KEY` in `backend/.env` (never exposed to React, logs, exceptions, or Git).
- **Environment-Driven Runtime Config:** `AI_PROVIDER` (`gemini`), `GEMINI_MODEL` (default `gemini-2.5-flash`), `GEMINI_TIMEOUT_SECONDS` (default `30`, converted to milliseconds for `google.genai.types.HttpOptions`), `GEMINI_MAX_RETRIES` (default `2`, bounded `0–5`), and `GEMINI_RETRY_BACKOFF_SECONDS` (default `1.0`).
- **Modular Service Layer (`backend/apps/ai/services/`):**
  - `base.py` — Abstract `BaseAIProvider` contract plus `ChatMessage` and `AIResponse` dataclasses (extensible for future providers without implementing any now).
  - `gemini_provider.py` — Concrete `GeminiProvider` translating multi-turn history (`user` -> `user`, `assistant` -> `model`, `system` -> `system_instruction`), enforcing timeouts, bounded exponential backoff retries on transient errors (`429`, timeouts, `5xx`), immediate failure on invalid keys (`400`/`401`/`403`), and redacted logging (never logs API keys or prompts).
  - `factory.py` — Provider registry (`get_ai_provider()`, currently registering only `"gemini"`).
  - `chat_service.py` — `AIService` application facade validating prompt/history inputs.
  - `exceptions.py` — Typed safe exceptions (`AIConfigurationError`, `AIAuthenticationError`, `AIRateLimitError`, `AITimeoutError`, `AIResponseError`).
- **Protected DRF Endpoint:** `POST /api/ai/generate/` (`IsAuthenticated`) validates `prompt`, optional multi-turn `history`, and optional `system_instruction`, invokes `AIService`, and maps domain exceptions to safe JSON error responses (`429`, `502`, `503`, `504`).

---

## 7. API Communication (Completed in Phase 6)

- **Protocol:** JSON over HTTPS (HTTP in local development) using RESTful conventions under `/api/`.
- **Implemented Route Namespaces:**
  - `GET /api/health/` (`AllowAny`) — Database and timezone readiness check.
  - `/api/accounts/`:
    - `POST /api/accounts/register/` (`AllowAny`, `AuthRateThrottle`) — User registration.
    - `POST /api/accounts/login/` & `POST /api/accounts/token/` (`AllowAny`, `AuthRateThrottle`) — JWT login returning `access`, `refresh`, and `user` profile.
    - `POST /api/accounts/token/refresh/` (`AllowAny`, `AuthRateThrottle`) — Refresh access token with refresh-token rotation.
    - `POST /api/accounts/token/verify/` (`AllowAny`, `AuthRateThrottle`) — Verify token authenticity.
    - `POST /api/accounts/logout/` (`IsAuthenticated`) — Blacklist refresh token on logout (`200 OK`).
    - `GET / PATCH /api/accounts/me/` (`IsAuthenticated`) — Retrieve or update authenticated user profile.
  - `/api/conversations/`:
    - `GET / POST /api/conversations/` (`IsAuthenticated`, owner-scoped) — List or create conversations.
    - `GET / PATCH / DELETE /api/conversations/<uuid:pk>/` (`IsAuthenticated`, owner-scoped, `404` on foreign IDs) — Retrieve with chronological messages, rename, or cascade-delete.
    - `GET / POST /api/conversations/<uuid:pk>/messages/` (`IsAuthenticated`, owner-scoped) — List chronological messages or save a message.
    - `POST /api/conversations/send/` & `POST /api/conversations/<uuid:pk>/send/` (`IsAuthenticated`, `AIChatRateThrottle`, owner-scoped) — Save user prompt, send prior history to Gemini, and save assistant response in MySQL.
  - `/api/ai/`:
    - `POST /api/ai/generate/` (`IsAuthenticated`, `AIChatRateThrottle`) — Direct Gemini generation endpoint.
- **Consistent JSON Error Handling (`backend/config/exceptions.py`):** Custom DRF `zivora_exception_handler` formats all errors (`400`, `401`, `403`, `404`, `405`, `429`, `500`) into `{"error", "code", ...}` without leaking stack traces or credentials.
- **Rate Limiting (`backend/config/throttling.py`):** Configurable DRF throttles (`anon`: `30/minute`, `user`: `120/minute`, `auth`: `10/minute`, `ai_chat`: `20/minute`).
- **CORS:** Managed by `django-cors-headers` with an explicit allowlist from `CORS_ALLOWED_ORIGINS` (`CORS_ALLOW_CREDENTIALS = False`).

---

## 8. Conversation Persistence (Implemented in Phase 5)

Relational storage in MySQL 8.0 CE (InnoDB with `utf8mb4_unicode_ci`) is implemented in `backend/apps/conversations/`:

- **`Conversation` (`apps/conversations/models.py`):**
  - `id` (`UUIDField` PK), `user` FK (`CASCADE`) to `AUTH_USER_MODEL`, `title` (`CharField(max_length=255)`, default `"New Conversation"`), `created_at`, `updated_at`.
  - Default ordering: `["-updated_at", "-created_at"]`.
  - Composite indexes: `conv_user_updated_idx (user, -updated_at)` and `conv_user_created_idx (user, -created_at)`.
- **`Message` (`apps/conversations/models.py`):**
  - `id` (`UUIDField` PK), `conversation` FK (`CASCADE`) to `Conversation`, `role` (`user` / `assistant` / `system`), `content` (`TextField`), optional `provider` & `model_name` metadata, `created_at`.
  - Default ordering: `["created_at", "id"]` (strict chronological ordering).
  - Composite index: `msg_conv_created_idx (conversation, created_at)`.
- **Migration:** `backend/apps/conversations/migrations/0001_initial.py`.
- **Authenticated, Owner-Scoped Endpoints (`/api/conversations/`):**
  - `GET /api/conversations/` — List authenticated user's conversations with `message_count`.
  - `POST /api/conversations/` — Create a new conversation owned by `request.user`.
  - `GET /api/conversations/<uuid:pk>/` — Retrieve conversation + chronologically ordered messages (`404` if not owned).
  - `PATCH /api/conversations/<uuid:pk>/` — Rename conversation (`404` if not owned).
  - `DELETE /api/conversations/<uuid:pk>/` — Cascade-delete conversation and its messages (`404` if not owned).
  - `GET/POST /api/conversations/<uuid:pk>/messages/` — List chronological messages or append a message (`404` if not owned).
  - `POST /api/conversations/send/` & `POST /api/conversations/<uuid:pk>/send/` — Persist user message, pass prior chronological history to Phase 4's `AIService` (Gemini), persist assistant reply, and return all records (`404` if not owned).

---

## 9. Security Principles

1. **Zero Hardcoded Secrets:** `DJANGO_SECRET_KEY`, database credentials, and `GEMINI_API_KEY` are loaded exclusively from environment variables. Missing `DJANGO_SECRET_KEY` fails fast with `ImproperlyConfigured`.
2. **Backend-Only AI Credentials:** `GEMINI_API_KEY` never appears in `frontend/`, Vite env variables (`VITE_*`), client bundles, or API responses.
3. **Strict Git Hygiene:** `.gitignore` rules exclude `.env`, `.env.*` (except `.env.example`), virtual environments, `node_modules`, build artifacts, bytecode caches, database dumps, and key/credential files.
4. **Deny-by-Default Authorization:** DRF defaults to `IsAuthenticated`; all user resources enforce ownership checks (`user=request.user`) returning `404` for foreign IDs.
5. **Input Validation, Rate Limiting & Output Safety:** Validate payloads, enforce scoped DRF throttles (`auth`, `ai_chat`, `user`, `anon`), and normalize errors via `config/exceptions.py` without leaking stack traces, prompts, or secrets.
6. **Production HTTPS/CSRF Hardening:** When `DEBUG=False`, Django enables `SECURE_SSL_REDIRECT`, `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`, `SECURE_HSTS_SECONDS`, `SECURE_CONTENT_TYPE_NOSNIFF`, `X_FRAME_OPTIONS = "DENY"`, and env-configurable `CSRF_TRUSTED_ORIGINS` (passes `manage.py check --deploy` with 0 warnings).
7. **Least Dependencies:** Only vetted, required packages are added to `requirements.txt` and `package.json` (`npm audit`: 0 vulnerabilities; `pip check`: 0 broken requirements).
