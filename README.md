# ZIVORA

ZIVORA is a full-stack AI chat web application built with **React 18 + Vite 6**, **Django 5.2 + Django REST Framework**, **MySQL 8.0 Community Edition** (`PyMySQL`), **JWT authentication** (`djangorestframework-simplejwt`), and the **Google Gemini API** (via the official `google-genai` Python SDK).

## High-Level Architecture

```text
React Frontend (Vite 6)
       |
       | HTTPS / REST API (Bearer JWT + Auto Refresh)
       |
Django REST Framework (backend/)
       |
       +---- MySQL 8.0 CE (Primary Database · PyMySQL · utf8mb4 · STRICT_TRANS_TABLES)
       |
       +---- AI Service Layer (backend/apps/ai/services/)
                    |
                    v
               Google Gemini API (google-genai SDK)
```

> **Strict Provider & Security Rule:** All AI calls execute exclusively on the Django backend using Google Gemini (`google-genai`). React never communicates directly with Gemini or MySQL, and no OpenAI, PostgreSQL, or SQLite dependencies or fallbacks exist anywhere in the project.

## Implemented Features

- **Authentication & Security:** User registration, JWT login (`access` + rotating `refresh`), automatic frontend token refresh with single-flight deduplication, logout with refresh-token blacklisting, authenticated user profile (`GET`/`PATCH`), scoped DRF rate throttling (`auth`, `ai_chat`, `user`, `anon`), consistent JSON error handling, and production HTTPS/HSTS/cookie hardening (`DEBUG=False`).
- **Persistent Chat & History:** Owner-scoped `Conversation` and `Message` models in MySQL 8.0 CE (`UUID` PKs, composite indexes, `CASCADE` deletes, chronological ordering), create/list/retrieve/rename/delete conversations, and multi-turn conversation continuation.
- **Google Gemini Service Layer:** Modular provider architecture (`BaseAIProvider`, factory, `GeminiProvider`) using `google-genai`, configurable model/timeout/bounded retries, safe domain error mapping, and redacted logging (never logs API keys or prompts).
- **Responsive React Interface:** Modern dark/light workspace with Login/Registration screens, collapsible desktop sidebar, mobile slide-over drawer, conversation history management, suggested prompt cards, multiline composer (`Enter` to send / `Shift+Enter` for newline), loading indicators, duplicate-submission prevention, and dismissible API error banners.

## Technology Stack

| Layer          | Technology                                                                              |
| :------------- | :-------------------------------------------------------------------------------------- |
| Frontend       | React 18, Vite 6 (`@rollup/wasm-node` override), JavaScript/JSX, CSS                    |
| Backend        | Python 3.12, Django 5.2, Django REST Framework 3.16                                     |
| Authentication | Django Auth + `djangorestframework-simplejwt` (with `token_blacklist`)                  |
| Database       | MySQL 8.0 Community Edition (`PyMySQL` + `cryptography` via `django.db.backends.mysql`) |
| Timezone       | `Asia/Kolkata` (`USE_TZ = True`)                                                        |
| AI Integration | Google Gemini API via official `google-genai` Python SDK                                |

## Documentation

- [Project Architecture](PROJECT_ARCHITECTURE.md)
- [Implementation Progress](IMPLEMENTATION_PROGRESS.md)
- [Environment Variables Reference](docs/ENVIRONMENT_VARIABLES.md)
- [Backend Setup, Migrations & MySQL Backup Guide](docs/BACKEND_SETUP.md)
- [Frontend Setup & Testing Guide](docs/FRONTEND_SETUP.md)

## Quick Start

1. Configure MySQL 8.0 CE (`zivora_db` + `zivora_user`) and `backend/.env` — see [docs/BACKEND_SETUP.md](docs/BACKEND_SETUP.md).
2. Run backend checks, migrations, and server:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe manage.py check
   .\.venv\Scripts\python.exe manage.py check_db
   .\.venv\Scripts\python.exe manage.py migrate
   .\.venv\Scripts\python.exe manage.py runserver
   ```
3. Run frontend tests, build, or dev server — see [docs/FRONTEND_SETUP.md](docs/FRONTEND_SETUP.md):
   ```powershell
   cd frontend
   npm test
   npm run dev
   ```
