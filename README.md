# URIDA Dashboard (Client + Server)

Urban road infrastructure dashboard with geospatial visualization, city-wise analytics, chainage tools, and role-based administration.

## Overview

This repository contains a full-stack project:

- `client/`: React application (Create React App) for maps, dashboards, analytics, and admin UI.
- `server/`: Node.js + Express API with PostgreSQL integration, JWT auth, and city-scoped data access.

Core capabilities include:

- Interactive map and GIS overlays (OpenLayers + GeoServer layers).
- Road, drain, and amenity analytics by city.
- Login/logout with token + cookie-based authentication.
- Role-based admin panel for user management and token/session monitoring.
- Chainage and patch APIs for road segment workflows.

## Tech Stack

- Frontend: React 19, React Router, OpenLayers, Chart.js
- Backend: Node.js, Express, PostgreSQL (`pg`)
- Security/Auth: JWT, role-based authorization, rate limiting, helmet, CORS
- Deployment-related files: `vercel.json`, `.vercel/`

## Repository Structure

```text
URIDA_DASHBOARD_clean/
|- client/                  # React app
|  |- src/
|  |- public/
|  |- package.json
|
|- server/                  # Express API
|  |- src/
|  |  |- routes/
|  |  |- controllers/
|  |  |- middleware/
|  |  |- config/
|  |- package.json
|
|- vercel.json
|- package.json             # minimal root package (not primary runtime entry)
```

## Prerequisites

- Node.js 18+ (recommended)
- npm 9+ (recommended)
- PostgreSQL instance with required city/user tables
- GeoServer instance for map layers (used by frontend map views)

## Environment Variables

Create `.env` files in both `server/` and `client/`.

### `server/.env`

```env
PORT=8060
DB_HOST=<your_db_host>
DB_PORT=5432
DB_USER=<your_db_user>
DB_PASS=<your_db_password>
DB_NAME=<your_db_name>
JWT_SECRET=<long_random_secret>

# Optional auth/cookie tuning (defaults exist in code)
AUTH_COOKIE_NAME=auth_token
JWT_COOKIE_MAX_AGE_MS=1800000
JWT_EXPIRES_IN=30m
COOKIE_SECURE=false
NODE_ENV=development
```

### `client/.env`

```env
REACT_APP_GEOSERVER_BASE=http://<geoserver-host>:8080/geoserver
```

Notes:

- `client/package.json` uses a proxy to `http://localhost:8060`, so keep backend `PORT=8060` in local development unless you also update the proxy.
- Some client code paths currently contain hardcoded `http://localhost:8060` endpoints for chainage/patch APIs; if backend port/host changes, update those paths.

## Installation

From project root:

```bash
cd client
npm install
```

```bash
cd ../server
npm install
```

## Running Locally

Start backend:

```bash
cd server
npm run dev
```

Start frontend in another terminal:

```bash
cd client
npm start
```

Default local URLs:

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:8060`

## Available Scripts

### Client (`client/`)

- `npm start`: run development server
- `npm run build`: create production build
- `npm test`: run tests

### Server (`server/`)

- `npm run dev`: start with nodemon
- `npm start`: start with node

## API Overview

Main route mounts (from backend app wiring):

- `/api` -> city/home summary and city-level endpoints
- `/api/auth` -> login/profile/logout
- `/api/road-networks` -> road/drain details, filters, summaries, analyses
- `/api/admin` -> admin-only user and active-token operations
- `/api/chainage/*`, `/api/create-patch`, `/api/patches/*`, `/api/patch-segments` -> chainage and patch workflows

## Authentication and Authorization

- Login issues JWT and supports cookie/header token handling.
- Protected routes use `verifyToken`.
- Admin-only routes use `verifyRole("admin")`.
- City scoping is enforced for non-admin users on city-dependent routes.
- Active token tracking and audit logs are implemented in backend middleware.

## Build and Deployment Notes

- Backend serves static files from `client/build` for non-API routes.
- `vercel.json` includes a rewrite to `index.html` for SPA routing.
- If deploying frontend and backend separately, ensure API base/proxy and CORS origins are updated accordingly.

## Important Implementation Notes

- Chainage routes currently create a separate PostgreSQL pool with hardcoded connection settings in `server/src/routes/chainage.js`. Move these credentials to environment variables before production use.
- Do not commit real secrets in `.env` files. Use placeholders and secret management in deployment platforms.

## Troubleshooting

- `401 Unauthorized` on protected APIs:
  - Verify login succeeded and browser includes credentials/cookies.
  - Confirm `JWT_SECRET` is set and consistent.
- Frontend cannot reach backend:
  - Ensure backend is running on `PORT=8060` (or update `client/package.json` proxy and hardcoded URLs).
- Map layers do not load:
  - Verify `REACT_APP_GEOSERVER_BASE` and GeoServer CORS/access settings.

## License

No explicit license is currently defined in this repository.
