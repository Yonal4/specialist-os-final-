# Specialist OS — SaaS Foundation

AI-powered business operations workspace built with React, TypeScript, Vite, Tailwind CSS, Express, and Firebase Firestore.

## Architecture Overview

- **Frontend (`src/`):** Preserves the approved white glassmorphism design system (`src/index.css`, `src/components/ui/*`, `src/components/layout/*`, `src/pages/*`), wrapped in `ErrorBoundary` with typed API client (`src/lib/api.ts`) and Firebase Web SDK (`src/lib/firebase.ts`).
- **Backend (`server.ts` + `server/`):** Modular Express + TypeScript server hosting `/api/*` routes alongside Vite middleware in development and static `dist/` assets in production.
  - `server/config/env.ts` — Zod-validated environment configuration.
  - `server/lib/logger.ts` — Structured JSON logger with automatic redaction of sensitive keys.
  - `server/lib/errors.ts` & `server/middleware/errorHandler.ts` — Typed domain errors and centralized HTTP error responses.
  - `server/lib/tenant.ts` — Multi-tenant organization isolation helpers (`organizationId` enforcement).
  - `server/middleware/validate.ts` — Zod request body/query validation middleware.
  - `server/routes/health.ts` — `GET /api/health` and `GET /api/v1/system/foundation` endpoints.
- **Database & Security (`firebase-blueprint.json`, `firestore.rules`, `server/db/`):**
  - Multi-tenant data model (`Organization`, `UserProfile`, `OrganizationMembership`, `MigrationRecord`).
  - Hardened Firestore security rules enforcing tenant isolation, strict schema validation, and PII protection.
  - Versioned schema migration verifier (`server/db/migrate.ts`).

## Marketing Automation

Stages 01–02 establish shared contracts, organization-scoped schema, RBAC permissions, and a versioned Marketing API. Marketing reuses the existing orchestrator, workflow engine, approval center, integration execution, tenant isolation, and UI system. See [Marketing Automation architecture](docs/marketing-automation/architecture.md) and [database/API notes](docs/marketing-automation/database-api.md).

## Environment Variables

Copy `.env.example` to `.env` for local development:

| Variable | Side | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | Server | `development` | Runtime mode (`development`, `test`, `production`) |
| `PORT` | Server | `3000` | HTTP server port |
| `LOG_LEVEL` | Server | `info` | Structured logger level (`debug`, `info`, `warn`, `error`) |
| `APP_URL` | Server | `http://localhost:3000` | Public application URL |
| `CORS_ORIGIN` | Server | `""` | Optional allowed origin override |
| `VITE_API_BASE_URL` | Client | `""` | Optional API base URL (uses same-origin `/api` when empty) |
| `GEMINI_API_KEY` | Server | — | Reserved for upcoming AI workspace features (server-only) |

## Local Development & Commands

```bash
# Install dependencies
npm install

# Run schema migration verification against firebase-blueprint.json
npm run db:migrate

# Start full-stack dev server (Express API + Vite SPA on port 3000)
npm run dev

# Run backend test suite
npm test

# Type-check TypeScript and lint Firestore security rules
npm run lint
npm run lint:rules

# Build production frontend bundle and start production server
npm run build
npm start
```
