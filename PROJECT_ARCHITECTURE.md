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
       +---- MongoDB (Primary Document Store)
       |
       +---- AI Service Layer (backend/src/services/ai/)
                    |
                    v
               Google Gemini API (@google/genai SDK)
```

Key architectural invariants:

- **No direct browser-to-AI calls:** React communicates solely with the Node.js REST API under `/api/`.
- **Google Gemini only:** The official `@google/genai` Node.js SDK is the sole AI provider integration. OpenAI APIs, SDKs, wrappers, and fallbacks are explicitly prohibited.
- **MongoDB only:** MongoDB (via the official `mongodb` Node.js driver) is the sole database backend. No relational or embedded fallback exists.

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
| `src/config/env.js` | Loads `backend/.env`, validates secrets, parses MongoDB, JWT, Gemini, CORS, and throttle settings |
| `src/config/database.js` | Official `mongodb` `MongoClient` connection manager, URI credential redaction, idempotent index initialization, and health diagnostics |
| `src/middleware/` | `corsConfig.js`, `rateLimiter.js` (`anon`, `user`, `auth`, `aiChat`), `auth.js` (Bearer JWT verification), and `errorHandler.js` (consistent `{error, code, ...}` JSON errors) |
| `src/utils/` | `password.js` (native `node:crypto` PBKDF2-SHA256/SHA1 verification & hashing + password strength validation), `uuid.js` (canonical RFC 4122 UUID generation & normalization), `validation.js` |
| `src/services/jwtService.js` | HS256 JWT issuance/verification (`token_type`, `user_id`, `jti`), atomic refresh-token rotation, and MongoDB `blacklisted_tokens` enforcement |
| `src/services/accountService.js` | MongoDB `users` & `counters` registration, credential verification, `last_login` tracking, and profile retrieval/updates |
| `src/services/conversationService.js` | Owner-scoped `conversations` & `messages` CRUD, atomic `$inc` `message_seq` chronological ordering, cascade deletes, pagination, and multi-turn Gemini persistence |
| `src/services/ai/` | Modular provider layer (`base.js`, `exceptions.js`, `geminiProvider.js`, `factory.js`, `chatService.js`) encapsulating the official `@google/genai` SDK |
| `src/controllers/`, `src/routes/` | Express HTTP controllers and `/api/` route wiring (`health`, `accounts`, `conversations`, `ai`) |
| `scripts/` | `checkDb.js` (`npm run check:db`), `initDb.js` (`npm run db:init`), and historical `migrateMysqlToMongo.js` (`npm run migrate:mysql`) |
| `tests/` | Automated unit, migration, and HTTP contract tests using `node:test` (`npm test`) |

---

## 4. MongoDB Integration

- Uses the official pure-JavaScript `mongodb` Node.js driver (`mongodb@^7.10.1`), requiring zero unsigned native `.node` addons under Windows Application Control.
- Connection configuration is loaded exclusively from environment variables (`MONGODB_URI`, `MONGODB_DB_NAME`, `MONGODB_MAX_POOL_SIZE`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS`), and URIs are redacted (`***:***@`) before logging.
- Collections and indexes (created idempotently via `npm --prefix backend run db:init` and on server boot):
  - **`counters`:** `{ _id: 'users', seq }` for atomic auto-incrementing integer user IDs compatible with existing JWT `user_id` claims.
  - **`users`:** unique indexes on `id`, `username`, and `email_lower`.
  - **`outstanding_tokens`:** unique index on `jti`, index on `user_id`, and TTL index (`expireAfterSeconds: 0`) on `expires_at`.
  - **`blacklisted_tokens`:** unique index on `jti` (enforcing atomic single-use refresh rotation without requiring replica-set multi-document transactions) and TTL index (`expireAfterSeconds: 0`) on `expires_at`.
  - **`conversations`:** `_id` / `id` canonical RFC 4122 UUID, `user_id`, `title`, `message_seq`, `created_at`, `updated_at`, indexed on `{ user_id: 1, updated_at: -1, created_at: -1 }` and `{ user_id: 1, created_at: -1 }`.
  - **`messages`:** `_id` / `id` canonical RFC 4122 UUID, `conversation_id`, `sequence`, `role`, `content`, `provider`, `model_name`, `created_at`, indexed on `{ conversation_id: 1, created_at: 1, sequence: 1, id: 1 }` and unique `{ conversation_id: 1, sequence: 1 }`.
- Database connectivity is verified via `GET /api/health/` (`ping` + best-effort `buildInfo`) and `npm --prefix backend run check:db`.

---

## 5. Authentication Architecture

- Uses HS256 JWTs (`jsonwebtoken`) with payload claims (`token_type`, `user_id`, `jti`, `iat`, `exp`) backed by MongoDB `users`, `outstanding_tokens`, and `blacklisted_tokens`.
- Password verification supports `pbkdf2_sha256` and `pbkdf2_sha1` hashes via constant-time `node:crypto.timingSafeEqual`, and hashes new accounts in `pbkdf2_sha256` format (`600000` iterations).
- Token flow:
  1. User signs in via `POST /api/accounts/login/` (or `/api/accounts/token/`) and receives short-lived `access` (30 min default), rotating `refresh` (7 day default), and `user` profile.
  2. Frontend sends `Authorization: Bearer <access_token>` on protected routes.
  3. `POST /api/accounts/token/refresh/` verifies the refresh token, atomically claims its `jti` in `blacklisted_tokens` (rejecting replays with `401`), and issues a rotated `access` + `refresh` pair.
  4. `POST /api/accounts/logout/` inserts the refresh token's `jti` into `blacklisted_tokens`.
- Every conversation and message query is strictly scoped to `req.user.id`, returning `404` for resources owned by another user to prevent IDOR enumeration.

---

## 6. Gemini Integration Architecture

- **Provider:** Google Gemini API via the official `@google/genai` Node.js SDK. Gemini is the sole implemented provider.
- **Key Management:** Obtained from Google AI Studio and loaded from `GEMINI_API_KEY` in `backend/.env` (never exposed to React, logs, exceptions, or Git).
- **Environment-Driven Runtime Config:** `AI_PROVIDER` (`gemini`), `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `GEMINI_TIMEOUT_SECONDS` (default `30`), `GEMINI_MAX_RETRIES` (default `2`, bounded `0–5`), and `GEMINI_RETRY_BACKOFF_SECONDS` (default `1.0`).
- **Modular Service Layer (`backend/src/services/ai/`):** `BaseAIProvider`, `GeminiProvider`, `factory.js`, `AIService`, and safe typed exceptions.

---

## 7. API Communication (`/api/`)

- **Public & Auth Endpoints:**
  - `GET /api/health/` — MongoDB connectivity and timezone (`Asia/Kolkata`) readiness check (`200` / `503`).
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

## 8. Security Principles

1. **Zero Hardcoded Secrets:** `JWT_SECRET`, `MONGODB_URI`, and `GEMINI_API_KEY` are loaded exclusively from environment variables; missing `JWT_SECRET` fails fast at startup and MongoDB URIs are redacted in all logs.
2. **Backend-Only AI Credentials:** `GEMINI_API_KEY` never appears in `frontend/`, `VITE_*` variables, client bundles, or API responses.
3. **Strict Git Hygiene:** `.gitignore` rules exclude `.env`, `.env.*` (except `.env.example`), `node_modules`, build artifacts, database dumps, and key/credential files.
4. **Deny-by-Default Ownership Isolation:** Protected endpoints require Bearer JWT auth and filter queries by `user_id`, returning `404` on foreign IDs.
5. **Input Validation, Rate Limiting, Security Headers & Output Safety:** Validates payloads, enforces scoped rate limits + `helmet()` headers, and returns safe JSON error envelopes without leaking prompts, tokens, or stack traces.
6. **Pure-JS Minimal Dependencies:** Zero unsigned native binaries, zero OpenAI dependencies, and `0` npm audit vulnerabilities.
