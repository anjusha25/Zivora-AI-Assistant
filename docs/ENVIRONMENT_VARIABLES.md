# ZIVORA – Environment Variables Reference

All runtime secrets and environment-specific settings are supplied through environment variables. Never commit `.env` files or real credentials to Git.

## 1. Backend Environment Variables (`backend/.env`)

Template: [backend/.env.example](../backend/.env.example)

### Node.js Server Core
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | `development` | Runtime environment (`development` or `production`) |
| `PORT` | No | `8000` | HTTP server port (`8000` matches Vite's `/api` proxy) |
| `HOST` | No | `127.0.0.1` | Bind host |
| `TIME_ZONE` | No | `Asia/Kolkata` | Reported application timezone |
| `JWT_SECRET` | **Yes** | *(falls back to `DJANGO_SECRET_KEY`)* | HS256 JWT signing secret (reusing a legacy `DJANGO_SECRET_KEY` preserves active tokens) |

### MySQL 8.0 Community Edition Database
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `DATABASE_NAME` | **Yes** | `""` | MySQL 8.0 CE database name (e.g., `zivora_db`) |
| `DATABASE_USER` | **Yes** | `""` | Dedicated MySQL user with least-privilege access to `zivora_db` |
| `DATABASE_PASSWORD` | **Yes** | `""` | MySQL user password (private; never commit or log) |
| `DATABASE_HOST` | Yes | `localhost` | MySQL host (`localhost` or production DB host) |
| `DATABASE_PORT` | Yes | `3306` | MySQL TCP port |
| `DATABASE_CONNECTION_LIMIT` | No | `10` | `mysql2` connection pool size |

### JWT Authentication & API Rate Limits
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `JWT_ACCESS_TOKEN_LIFETIME_MINUTES` | No | `30` | Access token lifetime in minutes |
| `JWT_REFRESH_TOKEN_LIFETIME_DAYS` | No | `7` | Refresh token lifetime in days (rotation & MySQL blacklisting enabled) |
| `API_THROTTLE_ANON` | No | `30/minute` | Default unauthenticated rate limit |
| `API_THROTTLE_USER` | No | `120/minute` | Default authenticated user rate limit |
| `API_THROTTLE_AUTH` | No | `10/minute` | Strict rate limit for register, login, and token endpoints |
| `API_THROTTLE_AI_CHAT` | No | `20/minute` | Per-user rate limit for Gemini prompt & chat send endpoints |

### Google Gemini AI (Backend Only)
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `AI_PROVIDER` | No | `gemini` | Active backend AI provider (`gemini` only) |
| `GEMINI_API_KEY` | **Yes (for live AI)** | `""` | Google AI Studio API key (strictly server-side; never expose to React) |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model identifier |
| `GEMINI_TIMEOUT_SECONDS` | No | `30` | Per-request timeout in seconds |
| `GEMINI_MAX_RETRIES` | No | `2` | Bounded retry attempts (`0–5`) for transient `429`/timeout/`5xx` errors |
| `GEMINI_RETRY_BACKOFF_SECONDS` | No | `1.0` | Base exponential backoff delay in seconds |

### CORS
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `CORS_ALLOWED_ORIGINS` | Yes | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated frontend origins allowed by CORS |

---

## 2. Frontend Environment Variables (`frontend/.env`)

Template: [frontend/.env.example](../frontend/.env.example)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | No | `/api` | Base URL for the ZIVORA REST API (e.g., `http://localhost:8000/api` or `/api` via Vite proxy / reverse proxy) |

> **Security Rule:** Every `VITE_*` variable is embedded into client-side JavaScript bundles. **Never** place `GEMINI_API_KEY`, `DATABASE_PASSWORD`, or `JWT_SECRET` in `frontend/.env`.
