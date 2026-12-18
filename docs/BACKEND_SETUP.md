# ZIVORA Backend Setup Guide

## Prerequisites

- **Python** 3.12+
- **MySQL 8.0 Community Edition** (`>= 8.0.11`, verified with `8.0.46`, running as `MySQL80` on port `3306`)
- **Google AI Studio API Key** (for Gemini integration in upcoming phases)

## 1. Create and Activate Virtual Environment

From the `backend/` directory:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

## 2. Install Dependencies

```powershell
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Installed packages:

- `Django` — Core web framework (`5.2.x`, `TIME_ZONE = "Asia/Kolkata"`)
- `djangorestframework` — REST API layer
- `djangorestframework-simplejwt` — JWT authentication + token blacklist
- `django-cors-headers` — CORS policy management
- `PyMySQL` — Pure-Python MySQLdb-compatible driver (registered via `pymysql.install_as_MySQLdb()` in `backend/config/__init__.py` for Django's `django.db.backends.mysql` backend)
- `cryptography` — Required by `PyMySQL` for MySQL 8.0 `caching_sha2_password` authentication
- `python-dotenv` — `.env` loader for local development
- `google-genai` — Official Google Gen AI Python SDK for Gemini

## 3. Create MySQL 8.0 CE Database and User

Ensure the Windows MySQL 8.0 service (`MySQL80`) is running, then connect with `mysql.exe` (it will prompt securely for your `root` password):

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
GRANT ALL PRIVILEGES ON test_zivora_db.* TO 'zivora_user'@'localhost';
FLUSH PRIVILEGES;
```

## 4. Configure Environment Variables (`backend/.env`)

Copy `backend/.env.example` to `backend/.env`:

```powershell
Copy-Item backend\.env.example backend\.env
```

Generate a strong random `DJANGO_SECRET_KEY` locally:

```powershell
backend\.venv\Scripts\python.exe -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"
```

Edit `backend/.env` with your local values:

| Variable | Description | Example |
| :--- | :--- | :--- |
| `DEBUG` | Enable Django debug mode (`False` in production) | `True` |
| `DJANGO_SECRET_KEY` | Strong random Django secret key (required) | *(paste generated key)* |
| `ALLOWED_HOSTS` | Comma-separated allowed hostnames | `localhost,127.0.0.1` |
| `DATABASE_NAME` | MySQL database name | `zivora_db` |
| `DATABASE_USER` | MySQL username | `zivora_user` |
| `DATABASE_PASSWORD` | MySQL password | *(your local DB password)* |
| `DATABASE_HOST` | MySQL host | `localhost` |
| `DATABASE_PORT` | MySQL port | `3306` |
| `DATABASE_CONN_MAX_AGE` | Persistent DB connection age in seconds | `60` |
| `JWT_ACCESS_TOKEN_LIFETIME_MINUTES` | JWT access token lifetime (minutes) | `30` |
| `JWT_REFRESH_TOKEN_LIFETIME_DAYS` | JWT refresh token lifetime (days) | `7` |
| `API_THROTTLE_ANON` | Default unauthenticated rate limit | `30/minute` |
| `API_THROTTLE_USER` | Default authenticated user rate limit | `120/minute` |
| `API_THROTTLE_AUTH` | Rate limit for register/login/token endpoints | `10/minute` |
| `API_THROTTLE_AI_CHAT` | Rate limit for Gemini prompt & chat send endpoints | `20/minute` |
| `AI_PROVIDER` | Active backend AI provider (`gemini` only in Phase 4) | `gemini` |
| `GEMINI_API_KEY` | API key from Google AI Studio (required for live Gemini calls) | *(your Gemini API key)* |
| `GEMINI_MODEL` | Gemini model identifier | `gemini-2.5-flash` |
| `GEMINI_TIMEOUT_SECONDS` | Per-request timeout in seconds | `30` |
| `GEMINI_MAX_RETRIES` | Bounded retries for transient timeout/429/5xx errors (`0–5`) | `2` |
| `GEMINI_RETRY_BACKOFF_SECONDS` | Base exponential backoff delay in seconds | `1.0` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed frontend origins | `http://localhost:5173,http://127.0.0.1:5173` |

> Never commit `backend/.env`.

## 5. Verify Configuration, Migrate, and Run Tests

```powershell
cd backend
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe manage.py check_db
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py test
```

Start the development server:

```powershell
.\.venv\Scripts\python.exe manage.py runserver
```

Verify the health endpoint at `http://127.0.0.1:8000/api/health/`.

## 6. MySQL 8.0 CE Backup and Recovery Procedures

Store backup dumps outside the Git repository (note: `*.sql` and `*.dump` are also ignored by `.gitignore`).

### Logical Backup (`mysqldump`)
Use `--single-transaction` for consistent InnoDB snapshots and `--default-character-set=utf8mb4` to preserve full 4-byte Unicode/emoji data:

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
3. Verify schema and data integrity after restore:
   ```powershell
   backend\.venv\Scripts\python.exe backend\manage.py check_db
   backend\.venv\Scripts\python.exe backend\manage.py showmigrations
   ```

## 7. Production Deployment Hardening Checklist

Before deploying to production:
- Set `DEBUG=False`, configure explicit `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, and `CSRF_TRUSTED_ORIGINS` (HTTPS origins only).
- Run `python manage.py check --deploy` and confirm `0` warnings.
- Run behind a production WSGI/ASGI server (e.g., Gunicorn/Uvicorn + Nginx/TLS terminator) and replace `LocMemCache` with a shared Redis cache if running multiple worker processes so DRF rate limits stay consistent across workers.
- See [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) for the complete variable reference.
