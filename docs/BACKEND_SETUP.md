# ZIVORA Backend Setup, MongoDB & Historical Migration Guide

The ZIVORA backend in `backend/` is built with **Node.js + Express**, **MongoDB** (official `mongodb` Node.js driver), **HS256 JWT authentication** with atomic refresh-token rotation and MongoDB blacklisting, and the official **Google Gemini Node.js SDK** (`@google/genai`). It serves the `/api/` REST contract on `http://127.0.0.1:8000` so the React + Vite frontend (`frontend/`) works without edits.

## Prerequisites

- **Node.js** 20+ (verified on Node 26)
- **npm** 10+
- **MongoDB** 6.0+ / 7.0+ / 8.0+ (local MongoDB Community Server or MongoDB Atlas cluster)
- **Google AI Studio Gemini API Key**

## 1. Install Dependencies

From the `backend/` directory:

```powershell
cd backend
npm install
```

Installed pure-JavaScript packages (zero native `.node` addons, zero OpenAI packages, `0` npm audit vulnerabilities):

- `express` — HTTP routing & middleware
- `mongodb` — Official MongoDB Node.js driver (`^7.10.1`)
- `jsonwebtoken` — HS256 JWT signing/verification
- `@google/genai` — Official Google Gen AI Node.js SDK
- `cors` — Explicit `CORS_ALLOWED_ORIGINS` allowlist
- `express-rate-limit` — Scoped rate limits (`anon`, `user`, `auth`, `ai_chat`)
- `helmet` — HTTP security headers
- `dotenv` — Loads `backend/.env`

## 2. Set Up MongoDB

Choose either a local MongoDB Community Server or MongoDB Atlas:

### Option A: Local MongoDB Community Server (Windows)
1. Install MongoDB Community Server from [mongodb.com/try/download/community](https://www.mongodb.com/try/download/community) (enable **Install MongoDB as a Service** during setup).
2. Confirm the `MongoDB` Windows service is running on `127.0.0.1:27017`.
3. Set `MONGODB_URI=mongodb://127.0.0.1:27017` and `MONGODB_DB_NAME=zivora_db` in `backend/.env`.

### Option B: MongoDB Atlas (Managed Cloud)
1. Create a free or dedicated cluster in MongoDB Atlas, add a database user with read/write access on `zivora_db`, and allow your IP address in Network Access.
2. Copy the driver connection string (`mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority`) into `MONGODB_URI` in `backend/.env` (never commit `backend/.env`).
3. Set `MONGODB_DB_NAME=zivora_db`.

## 3. Configure Environment Variables (`backend/.env`)

Copy `backend/.env.example` to `backend/.env`:

```powershell
Copy-Item backend\.env.example backend\.env
```

Generate a strong random `JWT_SECRET` locally if starting fresh (or keep your existing `JWT_SECRET` / `DJANGO_SECRET_KEY` value to preserve active JWT sessions):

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
| `JWT_SECRET` | HS256 signing secret (falls back to legacy `DJANGO_SECRET_KEY` if set) | *(required)* |
| `MONGODB_URI` | MongoDB connection string (private if containing credentials) | *(required)* |
| `MONGODB_DB_NAME` | Target MongoDB database name | `zivora_db` |
| `MONGODB_MAX_POOL_SIZE` | `MongoClient` max connection pool size | `10` |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | Fail-fast connect/selection timeout (ms) | `5000` |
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

## 4. Verify Connectivity, Initialize Indexes, and Run Tests

```powershell
cd backend
npm run check:db
npm run db:init
npm test
```

- `npm run check:db` pings MongoDB and reports server version, database name, and existing collections (with URI credentials redacted).
- `npm run db:init` idempotently creates all required unique, compound, and TTL indexes across `users`, `outstanding_tokens`, `blacklisted_tokens`, `conversations`, and `messages`.
- `npm test` runs the offline automated unit, API contract, and migration test suite using an in-memory mock (never touches production data).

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

## 6. MongoDB Backup and Recovery Procedures

Store backup archives outside the Git repository (`*.archive`, `*.gz`, `*.dump` should never be committed).

### Logical Backup (`mongodump`)
```powershell
mongodump --uri="$env:MONGODB_URI" --db=zivora_db --archive=zivora_mongo_backup_YYYYMMDD.archive.gz --gzip
```

### Recovery / Restore (`mongorestore`)
```powershell
mongorestore --uri="$env:MONGODB_URI" --nsInclude="zivora_db.*" --archive=zivora_mongo_backup_YYYYMMDD.archive.gz --gzip
npm --prefix backend run check:db
npm --prefix backend run db:init
```

---

## 7. Historical Migration Tool: Importing Existing Legacy MySQL Data into MongoDB

> **Historical Migration Notice:** MySQL has been removed from ZIVORA's runtime backend and dependencies. If you have existing user, conversation, message, or token-blacklist records in a previous MySQL `zivora_db` database, use the standalone, **read-only, non-destructive, rerunnable** importer at `backend/scripts/migrateMysqlToMongo.js`.

### Step 1: Back Up Your Legacy MySQL Database First
Never run a migration without a backup stored outside the Git repository:

```powershell
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" `
  -u zivora_user -p `
  --single-transaction `
  --default-character-set=utf8mb4 `
  zivora_db > zivora_legacy_mysql_backup_YYYYMMDD.sql
```

### Step 2: Dry-Run the Importer (No Writes to MongoDB)
Provide legacy MySQL connection details in your local shell session (never commit credentials; `MYSQL_PASSWORD` is passed via `MYSQL_PWD` to the local `mysql` CLI and never printed):

```powershell
$env:MYSQL_BIN = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
$env:MYSQL_HOST = "localhost"
$env:MYSQL_PORT = "3306"
$env:MYSQL_DATABASE = "zivora_db"
$env:MYSQL_USER = "zivora_user"
$env:MYSQL_PASSWORD = Read-Host "Legacy MySQL password" -AsSecureString | ConvertFrom-SecureString -AsPlainText

cd backend
npm run migrate:mysql -- --from-mysql --dry-run
```

*(Alternatively, import from a portable JSON snapshot with `npm run migrate:mysql -- --from-json path/to/export.json --dry-run`.)*

### Step 3: Execute the Idempotent Migration
Remove `--dry-run` once you have configured `MONGODB_URI` and `MONGODB_DB_NAME` in `backend/.env`:

```powershell
cd backend
npm run migrate:mysql -- --from-mysql
```

What the importer guarantees:
- **Zero writes to MySQL:** Executes only read-only `SELECT` queries; your legacy MySQL database and data remain untouched.
- **Safe to re-run:** Upserts every document by deterministic ID (`id` / `jti`) so re-running never creates duplicate users, conversations, messages, or blacklisted tokens.
- **Seamless user continuity:** Preserves integer `user.id` values (and advances `counters._id = 'users'` past the highest migrated ID), PBKDF2 password hashes (zero password resets required), canonical RFC 4122 UUIDs, chronological `sequence` values + `message_seq`, and revoked refresh tokens.

## 8. Production Deployment Checklist

- Set `NODE_ENV=production`, a strong unique `JWT_SECRET`, a TLS-enabled `MONGODB_URI`, and explicit HTTPS origins in `CORS_ALLOWED_ORIGINS`.
- Run behind an HTTPS reverse proxy (e.g., Nginx or Caddy).
- For multi-instance horizontal scaling, swap the in-memory `express-rate-limit` store for a shared Redis store.
- See [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) for the complete variable reference.
