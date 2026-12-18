# ZIVORA

ZIVORA is a full-stack AI chat web application built with **React 18 + Vite 6**, **Node.js + Express**, **MySQL 8.0 Community Edition** (`mysql2`), **HS256 JWT authentication** with refresh-token rotation and MySQL blacklisting, and the **Google Gemini API** (via the official `@google/genai` Node.js SDK).

## High-Level Architecture

```text
React Frontend (Vite 6)
       |
       | HTTPS / REST API (Bearer JWT + Auto Refresh)
       |
Node.js + Express REST API (backend/)
       |
       +---- MySQL 8.0 CE (Primary Database · mysql2 · utf8mb4 · STRICT_TRANS_TABLES)
       |
       +---- AI Service Layer (backend/src/services/ai/)
                    |
                    v
               Google Gemini API (@google/genai SDK)
```

> **Strict Provider & Security Rule:** All AI calls execute exclusively on the Node.js backend using Google Gemini (`@google/genai`). React never communicates directly with Gemini or MySQL, and no OpenAI, PostgreSQL, or SQLite dependencies or fallbacks exist anywhere in the project.

## Implemented Features

- **Authentication & Security:** User registration, JWT login (`access` + rotating `refresh`), Django PBKDF2-SHA256/SHA1 password hash compatibility, automatic frontend token refresh with single-flight deduplication, logout with MySQL refresh-token blacklisting, authenticated user profile (`GET`/`PATCH`), scoped rate limiting (`auth`, `ai_chat`, `user`, `anon`), Helmet security headers, explicit CORS allowlist, and consistent JSON error handling.
- **Persistent Chat & History:** Owner-scoped `conversations_conversation` and `conversations_message` tables in MySQL 8.0 CE (UUID keys, composite indexes, `CASCADE` deletes, atomic monotonic `sequence` chronological ordering), create/list/retrieve/rename/delete conversations, and multi-turn conversation continuation.
- **Google Gemini Service Layer:** Modular provider architecture (`BaseAIProvider`, factory, `GeminiProvider`) using `@google/genai`, configurable model/timeout/bounded retries, safe domain error mapping, and redacted logging (never logs API keys or prompts).
- **Responsive React Interface:** Modern dark/light workspace with Login/Registration screens, collapsible desktop sidebar, mobile slide-over drawer, conversation history management, suggested prompt cards, multiline composer (`Enter` to send / `Shift+Enter` for newline), loading indicators, duplicate-submission prevention, and dismissible API error banners.

## Technology Stack

| Layer          | Technology                                                                      |
| :------------- | :------------------------------------------------------------------------------ |
| Frontend       | React 18, Vite 6 (`@rollup/wasm-node` override), JavaScript/JSX, CSS            |
| Backend        | Node.js (ES Modules), Express 4 (`backend/`)                                    |
| Authentication | HS256 JWT (`jsonwebtoken`) + MySQL `token_blacklist_*` + native PBKDF2 hashing  |
| Database       | MySQL 8.0 Community Edition (`mysql2`, `utf8mb4`, `STRICT_TRANS_TABLES`)        |
| Timezone       | `Asia/Kolkata` (UTC timestamp storage)                                          |
| AI Integration | Google Gemini API via official `@google/genai` Node.js SDK                      |

## Documentation

- [Project Architecture](PROJECT_ARCHITECTURE.md)
- [Implementation Progress](IMPLEMENTATION_PROGRESS.md)
- [Environment Variables Reference](docs/ENVIRONMENT_VARIABLES.md)
- [Backend Setup, MySQL & Migration Guide](docs/BACKEND_SETUP.md)
- [Frontend Setup & Testing Guide](docs/FRONTEND_SETUP.md)

## Quick Start

1. Configure MySQL 8.0 CE (`zivora_db` + `zivora_user`) and `backend/.env` — see [docs/BACKEND_SETUP.md](docs/BACKEND_SETUP.md).
2. Install backend dependencies, verify MySQL, run tests, and start the Node.js server (`http://127.0.0.1:8000`):
   ```powershell
   cd backend
   npm install
   npm run check:db
   npm run db:init
   npm test
   npm run dev
   ```
3. Run frontend tests, build, or dev server (`http://localhost:5173`) — see [docs/FRONTEND_SETUP.md](docs/FRONTEND_SETUP.md):
   ```powershell
   cd frontend
   npm test
   npm run dev
   ```
