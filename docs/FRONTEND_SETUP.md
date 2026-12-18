# ZIVORA Frontend Setup Guide

## Prerequisites

- **Node.js** 20+ (LTS or current)
- **npm** 10+

## 1. Install Dependencies

From the `frontend/` directory:

```powershell
cd frontend
npm install
```

## 2. Configure Environment Variables

Copy `frontend/.env.example` to `frontend/.env`:

```powershell
Copy-Item .env.example .env
```

| Variable | Description | Example |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Base URL for the Django REST Framework API | `http://localhost:8000/api` |

> **Security Note:** Never place `GEMINI_API_KEY`, database credentials, or backend secrets in `frontend/.env`. All `VITE_*` variables are embedded into client-side bundles.

## 3. Available Scripts

```powershell
# Start local Vite development server (http://localhost:5173)
npm run dev

# Run frontend API client, JWT refresh, and service unit tests
npm test

# Create a production build in frontend/dist/
npm run build

# Preview the production build locally
npm run preview
```

## 4. API Communication & Local Dev Proxy

All frontend requests flow through `frontend/src/services/apiClient.js` (`authService.js` and `chatService.js`) to the Django REST Framework API:

- `frontend/vite.config.js` proxies `/api/*` requests to `http://127.0.0.1:8000` during local development (or set `VITE_API_BASE_URL` in `frontend/.env`).
- JWT tokens are managed in `frontend/src/services/tokenStorage.js` (memory + `sessionStorage`) with automatic single-flight token refresh on `401` responses.
- React never calls Google Gemini or MySQL directly. See [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md).

## 5. Rollup WebAssembly Override (Windows Application Control Compatibility)

`frontend/package.json` configures an npm override:

```json
"overrides": {
  "rollup": "npm:@rollup/wasm-node@^4.34.0"
}
```

This directs Vite to use the official Rollup WebAssembly package (`@rollup/wasm-node`) instead of unsigned native `.node` binaries that are blocked by Windows Smart App Control / Application Control policies.

> **Maintenance Note:** `esbuild@0.25.12` currently executes cleanly on Windows, though its binary is unsigned. When upgrading Vite or `esbuild` in the future, re-verify both `npm run dev` and `npm run build`.
