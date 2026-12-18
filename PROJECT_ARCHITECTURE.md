# ZIVORA – Project Architecture

This document defines the architecture, boundaries, data flow, and security principles of the ZIVORA application.

## 1. System Overview

ZIVORA follows a strict client-server separation:

```text
React Frontend (Vite)
       |
       | HTTPS / REST API (JSON + Bearer JWT)
       |
Node.js + Express REST API (backend/)
       |
       +---- MySQL 8.0 CE (Primary Relational Store)
       |
       +---- AI Service Layer (backend/src/services/ai/)
                    |
                    v
               Google Gemini API (@google/genai SDK)
```

Key architectural invariants:

- **No direct browser-to-AI calls:** React communicates solely with the Node.js REST API under `/api/`.
- **Google Gemini only:** The official `@google/genai` Node.js SDK is the sole AI provider integration. OpenAI APIs, SDKs, wrappers, and fallbacks are explicitly prohibited.
- **MySQL 8.0 CE only:** MySQL 8.0 Community Edition (`>= 8.0.11`) is the sole relational database backend. SQLite and PostgreSQL are never used as fallbacks.

---

## 2. Frontend Architecture (`frontend/`)

Built with React 18, Vite 6, JavaScript/JSX, HTML, and CSS, organized for clear separation of concerns:

| Directory / File | Responsibility |
| :--- | :--- |
| `public/` | Static assets served directly without bundling |
| `src/assets/` | Imported media, icons, and brand assets |
| `src/components/` | Reusable presentational and interactive UI components |
| `src/pages/` | Top-level route views (Auth, Chat workspace) |
| `src/layouts/` | Shared page shells (sidebar, header, split-pane layout) |
| `src/services/` | Centralized HTTP client & domain API modules (`apiClient.js`, `authService.js`, `chatService.js`, `tokenStorage.js`) |
| `src/hooks/` | Reusable stateful React hooks (`useChatWorkspace.js`) |
| `src/context/` | Cross-cutting React Context providers (`AuthContext.jsx`) |
| `src/styles/` | Global stylesheets, design tokens, and layout CSS |
| `src/utils/` | Pure helper functions (formatting, validation, error normalization) |
| `src/App.jsx` | Root component and route shell |
| `src/main.jsx` | React DOM bootstrap entrypoint |

Frontend constraints:

- Reads only public client config (`VITE_API_BASE_URL`, defaulting to `/api`) from Vite environment variables.
- Never stores or bundles `GEMINI_API_KEY`, database credentials, or backend secrets.
- Centralizes all HTTP traffic in `src/services/apiClient.js` with single-flight automatic JWT refresh on `401` and normalized `ApiError` handling.
- Uses Vite's dev proxy (`/api` -> `http://127.0.0.1:8000`) or `VITE_API_BASE_URL` for backend communication.
- Uses npm `overrides` (`"rollup": "npm:@rollup/wasm-node@^4.34.0"`) so Vite runs without unsigned native `.node` addons under Windows Application Control.

---

## 3. Backend Architecture (`backend/`)

ZIVORA's backend is a modular **Node.js + Express** ES module application serving the `/api/` REST contract on port `8000`:

| Module (`backend/`) | Responsibility |
| :--- | :--- |
| `src/config/env.js` | Loads `backend/.env`, validates secrets, parses MySQL, JWT, Gemini, CORS, and throttle settings |
| `src/config/database.js` | `mysql2/promise` connection pool (`utf8mb4`, `STRICT_TRANS_TABLES`, UTC timestamps), health diagnostics, and idempotent schema initialization |
| `src/middleware/` | `corsConfig.js`, `rateLimiter.js` (`anon`, `user`, `auth`, `aiChat`), `auth.js` (Bearer JWT verification), and `errorHandler.js` (consistent `{error, code, ...}` JSON errors) |
| `src/utils/` | `password.js` (native `node:crypto` Django PBKDF2-SHA256/SHA1 verification & hashing + password strength validation), `uuid.js` (RFC 4122 <-> MySQL `CHAR(32)`), `validation.js` |
| `src/services/jwtService.js` | HS256 JWT issuance/verification matching SimpleJWT claims (`token_type`, `user_id`, `jti`), refresh-token rotation, and MySQL `token_blacklist_*` revocation |
| `src/services/accountService.js` | `auth_user` registration, credential verification, `last_login` tracking, and profile retrieval/updates |
| `src/services/conversationService.js` | Owner-scoped `conversations_conversation` & `conversations_message` CRUD, InnoDB `SELECT ... FOR UPDATE` monotonic `sequence` assignment, DRF-compatible pagination, and multi-turn Gemini persistence |
| `src/services/ai/` | Modular provider layer (`base.js`, `exceptions.js`, `geminiProvider.js`, `factory.js`, `chatService.js`) encapsulating the official `@google/genai` SDK |
| `src/controllers/`, `src/routes/` | Express HTTP controllers and `/api/` route wiring (`health`, `accounts`, `conversations`, `ai`) |
| `scripts/` | `checkDb.js` (`npm run check:db`) and `initSchema.js` (`npm run db:init`) |
| `tests/` | Automated unit and HTTP route tests using `node:test` (`npm test`) |

---

## 4. MySQL 8.0 CE Integration

- Uses the pure-JavaScript `mysql2/promise` driver (`charset: 'utf8mb4'`, `timezone: 'Z'`) with a connection event hook that enforces `SET SESSION sql_mode='STRICT_TRANS_TABLES'` on every pooled connection.
- Zero native `.node` binaries are required, maintaining full compatibility with Windows Application Control.
- Preserves the exact MySQL 8.0 schema and existing data created by the original Django backend (`auth_user`, `token_blacklist_outstandingtoken`, `token_blacklist_blacklistedtoken`, `conversations_conversation`, `conversations_message`).
- Database connectivity is verified via `GET /api/health/` and `npm --prefix backend run check:db`.
- All connection parameters are loaded exclusively from environment variables (`DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_CONNECTION_LIMIT`).
- No silent fallback to SQLite or PostgreSQL exists anywhere in the codebase.

---

## 5. Authentication Architecture

- Uses HS256 JWTs (`jsonwebtoken`) with SimpleJWT-compatible payload claims (`token_type`, `user_id`, `jti`, `iat`, `exp`) backed by MySQL `auth_user`, `token_blacklist_outstandingtoken`, and `token_blacklist_blacklistedtoken`.
- Password verification supports existing Django `pbkdf2_sha256` and `pbkdf2_sha1` hashes via constant-time `node:crypto.timingSafeEqual`, and hashes new accounts in `pbkdf2_sha256` format (`600000` iterations).
- Token flow:
  1. User signs in via `POST /api/accounts/login/` (or `/api/accounts/token/`) and receives short-lived `access` (30 min default), rotating `refresh` (7 day default), and `user` profile.
  2. Frontend sends `Authorization: Bearer <access_token>` on protected routes.
  3. `POST /api/accounts/token/refresh/` verifies the refresh token is active and not blacklisted, blacklists the old refresh token in MySQL, and issues a rotated `access` + `refresh` pair.
  4. `POST /api/accounts/logout/` blacklists the refresh token in MySQL.
- Every conversation and message query is strictly scoped to `req.user.id`, returning `404` for resources owned by another user to prevent IDOR enumeration.

---

## 6. Gemini Integration Architecture

- **Provider:** Google Gemini API via the official `@google/genai` Node.js SDK. Gemini is the sole implemented provider.
- **Key Management:** Obtained from Google AI Studio and loaded from `GEMINI_API_KEY` in `backend/.env` (never exposed to React, logs, exceptions, or Git).
- **Environment-Driven Runtime Config:** `AI_PROVIDER` (`gemini`), `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `GEMINI_TIMEOUT_SECONDS` (default `30`), `GEMINI_MAX_RETRIES` (default `2`, bounded `0–5`), and `GEMINI_RETRY_BACKOFF_SECONDS` (default `1.0`).
- **Modular Service Layer (`backend/src/services/ai/`):**
  - `base.js` — `BaseAIProvider` interface contract.
  - `geminiProvider.js` — `GeminiProvider` translating multi-turn history (`user` -> `user`, `assistant` -> `model`, `system` -> `systemInstruction`), enforcing request timeouts + `Promise.race` guards, bounded exponential backoff retries on transient errors (`429`, timeouts, `5xx`), immediate failure on invalid keys (`400`/`401`/`403`), and redacted logging.
  - `factory.js` — Provider registry (`getAIProvider()`, currently registering only `"gemini"`).
  - `chatService.js` — `AIService` application facade validating prompt/history inputs.
  - `exceptions.js` — Typed safe exceptions (`AIConfigurationError`, `AIAuthenticationError`, `AIRateLimitError`, `AITimeoutError`, `AIResponseError`).

---

## 7. API Communication (`/api/`)

- **Public & Auth Endpoints:**
  - `GET /api/health/` — MySQL connectivity and timezone (`Asia/Kolkata`) readiness check (`200` / `503`).
  - `POST /api/accounts/register/` (`auth` rate limit) — User registration (`201`, `{ user }`).
  - `POST /api/accounts/login/` & `POST /api/accounts/token/` (`auth` rate limit) — Login (`200`, `{ access, refresh, user }`).
  - `POST /api/accounts/token/refresh/` (`auth` rate limit) — Refresh rotation (`200`, `{ access, refresh }`).
  - `POST /api/accounts/token/verify/` (`auth` rate limit) — Token verification (`200`, `{}`).
  - `POST /api/accounts/logout/` (Bearer JWT) — Blacklist refresh token (`200`, `{ detail }`).
  - `GET / PATCH /api/accounts/me/` (Bearer JWT) — Retrieve or update authenticated user profile (`200`).
- **Protected Chat & AI Endpoints (Bearer JWT):**
  - `GET / POST /api/conversations/` — Paginated list (`{ count, next, previous, results }`) or create conversation (`201`).
  - `GET / PATCH / DELETE /api/conversations/:id/` — Retrieve with chronological messages, rename, or cascade-delete (`404` on foreign or invalid IDs).
  - `GET / POST /api/conversations/:id/messages/` — List chronological messages or append a message.
  - `POST /api/conversations/send/` & `POST /api/conversations/:id/send/` (`ai_chat` rate limit) — Save user prompt, send prior chronological history to Gemini, save assistant reply, and return `{ conversation, user_message, assistant_message }` (`201`).
  - `POST /api/ai/generate/` (`ai_chat` rate limit) — Direct Gemini generation endpoint (`200`, `{ reply, provider, model, usage }`).
- **Consistent JSON Error Handling (`backend/src/middleware/errorHandler.js`):** All errors return `{ error, code, details?, retry_after? }` without leaking stack traces or credentials.
- **Rate Limiting (`backend/src/middleware/rateLimiter.js`):** Configurable via environment (`anon`: `30/minute`, `user`: `120/minute`, `auth`: `10/minute`, `ai_chat`: `20/minute`).
- **CORS:** Explicit allowlist from `CORS_ALLOWED_ORIGINS` (`credentials: false`).

---

## 8. Conversation Persistence

Relational storage in MySQL 8.0 CE (InnoDB with `utf8mb4_unicode_ci`):

- **`conversations_conversation`:** `id` (`CHAR(32)` UUID PK), `user_id` FK (`CASCADE`) to `auth_user.id`, `title` (`VARCHAR(255)`), `created_at` (`DATETIME(6)`), `updated_at` (`DATETIME(6)`), ordered by `updated_at DESC, created_at DESC`.
- **`conversations_message`:** `id` (`CHAR(32)` UUID PK), `conversation_id` FK (`CASCADE`), `role` (`user`/`assistant`/`system`), `content` (`LONGTEXT`), `provider`, `model_name`, `sequence` (`INT UNSIGNED`, monotonically assigned per conversation under InnoDB row lock), `created_at` (`DATETIME(6)`), ordered by `created_at ASC, sequence ASC, id ASC`.

---

## 9. Security Principles

1. **Zero Hardcoded Secrets:** `JWT_SECRET`, database credentials, and `GEMINI_API_KEY` are loaded exclusively from environment variables; missing `JWT_SECRET` (and `DJANGO_SECRET_KEY`) fails fast at startup.
2. **Backend-Only AI Credentials:** `GEMINI_API_KEY` never appears in `frontend/`, `VITE_*` variables, client bundles, or API responses.
3. **Strict Git Hygiene:** `.gitignore` rules exclude `.env`, `.env.*` (except `.env.example`), `node_modules`, build artifacts, database dumps, and key/credential files.
4. **Deny-by-Default Ownership Isolation:** Protected endpoints require Bearer JWT auth and filter queries by `user_id`, returning `404` on foreign IDs.
5. **Input Validation, Rate Limiting, Security Headers & Output Safety:** Validates payloads, enforces scoped rate limits + `helmet()` headers, and returns safe JSON error envelopes without leaking prompts, tokens, or stack traces.
6. **Pure-JS Minimal Dependencies:** Zero unsigned native binaries, zero OpenAI/PostgreSQL/SQLite packages, and `0` npm audit vulnerabilities.
