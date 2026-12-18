# ZIVORA Backend Setup, MySQL & Migration Guide

The ZIVORA backend in `backend/` is built with **Node.js + Express**, **MySQL 8.0 Community Edition** (`mysql2`), **HS256 JWT authentication** with refresh-token rotation and MySQL blacklisting, and the official **Google Gemini Node.js SDK** (`@google/genai`). It serves the `/api/` REST contract on `http://127.0.0.1:8000` so the React + Vite frontend (`frontend/`) works without edits.

## Prerequisites

- **Node.js** 20+ (verified on Node 26)
- **npm** 10+
- **MySQL 8.0 Community Edition** (`>= 8.0.11`, verified with `8.0.46`, running as `MySQL80` on port `3306`)
- **Google AI Studio Gemini API Key**

## 1. Install Dependencies

From the `backend/` directory:

```powershell
cd backend
npm install
```

Installed pure-JavaScript packages (zero native `.node` addons, zero OpenAI/PostgreSQL/SQLite packages):

- `express` — HTTP routing & middleware
- `mysql2` — Pure-JS MySQL 8.0 connection pool (`utf8mb4` + `STRICT_TRANS_TABLES` + `caching_sha256_password`)
- `jsonwebtoken` — HS256 JWT signing/verification matching SimpleJWT claims
- `@google/genai` — Official Google Gen AI Node.js SDK
- `cors` — Explicit `CORS_ALLOWED_ORIGINS` allowlist
- `express-rate-limit` — Scoped rate limits (`anon`, `user`, `auth`, `ai_chat`)
- `helmet` — HTTP security headers
- `dotenv` — Loads `backend/.env`

## 2. Create MySQL 8.0 CE Database and User

Ensure the Windows MySQL 8.0 service (`MySQL80`) is running, then connect with `mysql.exe` (it prompts securely for your `root` password):

```powershell
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p
```

Run the following SQL (replace the placeholder password with your own strong local password — never commit it to Git):

```sql
CREATE DATABASE IF NOT EXISTS zivora_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'zivora_user'@'localhost'
  IDENTIFIED BY 'choose-your-strong-local-password';

GRANT ALL PRIVILEGES ON zivora_db.* TO 'zivora_user'@'localhost';
FLUSH PRIVILEGES;
```

> If you are migrating from the previous Django backend on the same MySQL instance, **keep your existing `zivora_db` database and user data intact** — do not drop or recreate tables.

## 3. Configure Environment Variables (`backend/.env`)

Copy `backend/.env.example` to `backend/.env`:

```powershell
Copy-Item backend\.env.example backend\.env
```

Generate a strong random `JWT_SECRET` locally if you are starting fresh (or keep your existing `DJANGO_SECRET_KEY` value so previously issued JWTs stay valid):

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

Edit `backend/.env` with your local values (never commit `.env`):

| Variable | Description | Default |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` or `production` | `development` |
| `PORT` | HTTP port (`8000` matches Vite's `/api` proxy) | `8000` |
| `HOST` | Bind host | `127.0.0.1` |
| `TIME_ZONE` | Reported application timezone | `Asia/Kolkata` |
| `JWT_SECRET` | HS256 signing secret (falls back to `DJANGO_SECRET_KEY` if set) | *(required)* |
| `DATABASE_NAME` | MySQL database name | `zivora_db` |
| `DATABASE_USER` | MySQL username | `zivora_user` |
| `DATABASE_PASSWORD` | MySQL password | *(private)* |
| `DATABASE_HOST` | MySQL host | `localhost` |
| `DATABASE_PORT` | MySQL port | `3306` |
| `DATABASE_CONNECTION_LIMIT` | `mysql2` pool size | `10` |
| `JWT_ACCESS_TOKEN_LIFETIME_MINUTES` | Access token lifetime (minutes) | `30` |
| `JWT_REFRESH_TOKEN_LIFETIME_DAYS` | Refresh token lifetime (days) | `7` |
| `API_THROTTLE_ANON` | Unauthenticated rate limit | `30/minute` |
| `API_THROTTLE_USER` | Authenticated user rate limit | `120/minute` |
| `API_THROTTLE_AUTH` | Auth endpoint rate limit (register/login/token) | `10/minute` |
| `API_THROTTLE_AI_CHAT` | AI generation & chat send rate limit | `20/minute` |
| `AI_PROVIDER` | Active AI provider (`gemini` only) | `gemini` |
| `GEMINI_API_KEY` | Google AI Studio API key (backend-only) | *(private)* |
| `GEMINI_MODEL` | Gemini model identifier | `gemini-3.5-flash-lite` |
| `GEMINI_TIMEOUT_SECONDS` | Per-request timeout in seconds | `30` |
| `GEMINI_MAX_RETRIES` | Bounded retries (`0–5`) on transient timeout/429/5xx | `2` |
| `GEMINI_RETRY_BACKOFF_SECONDS` | Base exponential backoff delay in seconds | `1.0` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed frontend origins | `http://localhost:5173,http://127.0.0.1:5173` |

## 4. Verify MySQL Connectivity, Schema, and Tests

Run against your MySQL 8.0 `zivora_db` database (`db:init` is idempotent and preserves all existing user, conversation, message, and token blacklist tables):

```powershell
cd backend
npm run check:db
npm run db:init
npm test
```

## 5. Start the Backend and Connect the React Frontend

Terminal 1 — Start the Node.js backend on `http://127.0.0.1:8000`:

```powershell
cd backend
npm run dev
```

Verify the health endpoint at `http://127.0.0.1:8000/api/health/`.

Terminal 2 — Start the unchanged React + Vite frontend on `http://localhost:5173`:

```powershell
cd frontend
npm run dev
```

Vite's proxy in `frontend/vite.config.js` (`/api` -> `http://127.0.0.1:8000`) routes all frontend API calls directly to the Node.js backend.

## 6. Django -> Node.js Migration Compatibility Notes

### Password Hashing (`auth_user.password`)
- Django 5.2 hashes passwords by default using `PBKDF2PasswordHasher` (`pbkdf2_sha256$<iterations>$<salt>$<base64>`).
- `backend/src/utils/password.js` implements native `node:crypto.pbkdf2` + `crypto.timingSafeEqual` verification for both `pbkdf2_sha256` and `pbkdf2_sha1`, and hashes newly registered passwords in the exact same `pbkdf2_sha256` format (`600000` iterations).
- **Migration Impact:** Existing Django users with standard PBKDF2 hashes continue signing in with **zero password reset or data migration required**. Only accounts manually created with third-party hashers (`argon2` or `bcrypt` — neither was installed in ZIVORA) would require a password reset.

### JWT & Refresh-Token Blacklist (`token_blacklist_*`)
- `backend/src/services/jwtService.js` signs and verifies HS256 JWTs with SimpleJWT-compatible claims (`token_type`, `user_id`, `jti`, `exp`, `iat`) and reads/writes directly to the existing MySQL `token_blacklist_outstandingtoken` and `token_blacklist_blacklistedtoken` tables.
- **Migration Impact:** Keeping `JWT_SECRET` (or `DJANGO_SECRET_KEY`) equal to the previous Django signing secret preserves all active tokens, refresh-token rotation, and previously blacklisted refresh tokens. Rotating to a new `JWT_SECRET` invalidates existing sessions so users sign in once to obtain fresh tokens.

### UUID & Chronological Message Ordering (`conversations_*`)
- Existing `conversations_conversation.id`, `conversations_message.id`, and `conversations_message.conversation_id` columns store lowercase `CHAR(32)` UUIDs without hyphens. `backend/src/utils/uuid.js` converts transparently between MySQL `CHAR(32)` and RFC 4122 hyphenated UUIDs in JSON.
- `conversations_message.sequence` is assigned monotonically per conversation using InnoDB row locking (`SELECT ... FOR UPDATE`), guaranteeing chronological order (`created_at ASC, sequence ASC, id ASC`) even when timestamps are identical.

## 7. MySQL 8.0 CE Backup and Recovery Procedures

Store backup dumps outside the Git repository (`*.sql` and `*.dump` are ignored by `.gitignore`).

### Logical Backup (`mysqldump`)
Use `--single-transaction` for consistent InnoDB snapshots and `--default-character-set=utf8mb4` to preserve 4-byte Unicode/emoji data:

```powershell
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" `
  -u zivora_user -p `
  --single-transaction `
  --routines `
  --triggers `
  --default-character-set=utf8mb4 `
  zivora_db > zivora_backup_YYYYMMDD.sql
```

### Recovery / Restore
1. Ensure the target database exists with `utf8mb4`:
   ```sql
   CREATE DATABASE IF NOT EXISTS zivora_db
     CHARACTER SET utf8mb4
     COLLATE utf8mb4_unicode_ci;
   ```
2. Restore the dump using `mysql.exe`:
   ```powershell
   Get-Content zivora_backup_YYYYMMDD.sql | & "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u zivora_user -p --default-character-set=utf8mb4 zivora_db
   ```
3. Verify connectivity and schema after restore:
   ```powershell
   npm --prefix backend run check:db
   npm --prefix backend run db:init
   ```

## 8. Production Deployment Checklist

- Set `NODE_ENV=production`, a strong unique `JWT_SECRET`, and explicit HTTPS origins in `CORS_ALLOWED_ORIGINS`.
- Run behind an HTTPS reverse proxy (e.g., Nginx or Caddy) and configure `app.set('trust proxy', 1)` if deploying behind a load balancer.
- For multi-instance horizontal scaling, swap the in-memory `express-rate-limit` store for a shared Redis store.
- See [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) for the complete variable reference.
