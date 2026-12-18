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
| `JWT_SECRET` | **Yes** | *(falls back to legacy `DJANGO_SECRET_KEY`)* | HS256 JWT signing secret |

### MongoDB Database
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `MONGODB_URI` | **Yes** | `""` | MongoDB connection string (e.g., `mongodb://127.0.0.1:27017` or `mongodb+srv://...`; never commit credentials) |
| `MONGODB_DB_NAME` | No | `zivora_db` | Target MongoDB database name |
| `MONGODB_MAX_POOL_SIZE` | No | `10` | Maximum `MongoClient` connection pool size (`1–100`) |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | No | `5000` | Fail-fast server selection & connect timeout in ms (`500–60000`) |

### JWT Authentication & API Rate Limits
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `JWT_ACCESS_TOKEN_LIFETIME_MINUTES` | No | `30` | Access token lifetime in minutes |
| `JWT_REFRESH_TOKEN_LIFETIME_DAYS` | No | `7` | Refresh token lifetime in days (rotation & MongoDB blacklisting enabled) |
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

> **Security Rule:** Every `VITE_*` variable is embedded into client-side JavaScript bundles. **Never** place `GEMINI_API_KEY`, `MONGODB_URI`, or `JWT_SECRET` in `frontend/.env`.
