# ZIVORA – Environment Variables Reference

All runtime secrets and environment-specific settings are supplied through environment variables. Never commit `.env` files or real credentials to Git.

## 1. Backend Environment Variables (`backend/.env`)

Template: [backend/.env.example](../backend/.env.example)

### Django Core
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `DEBUG` | Yes | `False` | Enable Django debug mode (`True` locally, **must be `False` in production**) |
| `DJANGO_SECRET_KEY` | **Yes** | *(none — fails fast)* | Cryptographically random 50+ character Django secret key |
| `ALLOWED_HOSTS` | Production | `localhost,127.0.0.1` (when `DEBUG=True`) | Comma-separated hostnames permitted to serve Django |

### MySQL 8.0 Community Edition Database
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `DATABASE_NAME` | **Yes** | `""` | MySQL 8.0 CE database name (e.g., `zivora_db`) |
| `DATABASE_USER` | **Yes** | `""` | Dedicated MySQL user with least-privilege access to `zivora_db` |
| `DATABASE_PASSWORD` | **Yes** | `""` | MySQL user password (private; never commit or log) |
| `DATABASE_HOST` | Yes | `localhost` | MySQL host (`localhost` or production DB host) |
| `DATABASE_PORT` | Yes | `3306` | MySQL TCP port |
| `DATABASE_CONN_MAX_AGE` | No | `60` | Persistent connection lifetime in seconds |

### JWT Authentication & API Rate Limits
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `JWT_ACCESS_TOKEN_LIFETIME_MINUTES` | No | `30` | Access token lifetime in minutes |
| `JWT_REFRESH_TOKEN_LIFETIME_DAYS` | No | `7` | Refresh token lifetime in days (rotation & blacklisting enabled) |
| `API_THROTTLE_ANON` | No | `30/minute` | Default unauthenticated rate limit |
| `API_THROTTLE_USER` | No | `120/minute` | Default authenticated user rate limit |
| `API_THROTTLE_AUTH` | No | `10/minute` | Strict rate limit for register, login, and token endpoints |
| `API_THROTTLE_AI_CHAT` | No | `20/minute` | Per-user rate limit for Gemini prompt & chat send endpoints |

### Google Gemini AI (Backend Only)
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `AI_PROVIDER` | No | `gemini` | Active backend AI provider (`gemini` only) |
| `GEMINI_API_KEY` | **Yes (for live AI)** | `""` | Google AI Studio API key (strictly server-side; never expose to React) |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model identifier |
| `GEMINI_TIMEOUT_SECONDS` | No | `30` | Per-request timeout in seconds (passed in ms to `google-genai`) |
| `GEMINI_MAX_RETRIES` | No | `2` | Bounded retry attempts (`0–5`) for transient `429`/timeout/`5xx` errors |
| `GEMINI_RETRY_BACKOFF_SECONDS` | No | `1.0` | Base exponential backoff delay in seconds |

### CORS, CSRF & Production HTTPS Hardening
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `CORS_ALLOWED_ORIGINS` | Yes | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated frontend origins allowed by CORS |
| `CSRF_TRUSTED_ORIGINS` | Production | `""` | Comma-separated HTTPS origins trusted for CSRF (e.g., `https://app.zivora.example`) |
| `SECURE_SSL_REDIRECT` | Production (`DEBUG=False`) | `True` | Redirect HTTP requests to HTTPS when `DEBUG=False` |
| `SESSION_COOKIE_SECURE` | Production (`DEBUG=False`) | `True` | Mark session cookies HTTPS-only when `DEBUG=False` |
| `CSRF_COOKIE_SECURE` | Production (`DEBUG=False`) | `True` | Mark CSRF cookies HTTPS-only when `DEBUG=False` |
| `SECURE_HSTS_SECONDS` | Production (`DEBUG=False`) | `31536000` | HSTS max-age in seconds when `DEBUG=False` |
| `SECURE_HSTS_INCLUDE_SUBDOMAINS` | Production (`DEBUG=False`) | `True` | Include subdomains in HSTS header when `DEBUG=False` |
| `SECURE_HSTS_PRELOAD` | Production (`DEBUG=False`) | `False` | Enable HSTS preload directive when ready |

---

## 2. Frontend Environment Variables (`frontend/.env`)

Template: [frontend/.env.example](../frontend/.env.example)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | No | `/api` | Base URL for Django REST Framework API (e.g., `http://localhost:8000/api` or `/api` via Vite proxy / reverse proxy) |

> **Security Rule:** Every `VITE_*` variable is embedded into client-side JavaScript bundles. **Never** place `GEMINI_API_KEY`, `DATABASE_PASSWORD`, or `DJANGO_SECRET_KEY` in `frontend/.env`.
