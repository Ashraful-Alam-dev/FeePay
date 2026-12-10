# FeeFlow Lite

A small fee-collection app for an institute, built as a backend learning project: money correctness, transactions, row locks, idempotency, authorization, safe uploads, background jobs, scheduling, caching and rate limiting.

> This file describes the project **as of the latest commit**.

## Current state
**C1 Foundation is done.** Next: C2 (auth, students). Plan: 5 steps, C1–C5, in [docs/plan.md](docs/plan.md).

## What works
- `backend/` (NestJS 12) reads `backend/.env` and refuses to start if a value is missing or invalid.
- `GET /api/health` reports whether PostgreSQL and Redis answer (503 if either is down).
- Drizzle schema for all 11 tables, the first migration (`drizzle/0000_init.sql`) and a seed: 2 fee plans, 1 admin, 1 staff user for batch A.
- Money: `numeric(12,2)` + `decimal.js` (`src/money/money.ts`), with CHECK constraints in the database.
- Tests: unit tests plus integration tests against a real test database (`neondb_test`) and Redis.
- `frontend/` is still the Next.js starter page.

## Stack
Next.js · NestJS · PostgreSQL (Neon) + Drizzle · BullMQ on Redis Cloud · Cloudinary · Jest.
Only Node.js is installed locally; everything else is hosted.

## Run it
Needs Node.js 22+.

1. Env files, one per app (never commit the real ones):
   - `backend/.env.example` → `backend/.env`: all secrets (database, Redis, JWT, Cloudinary, seed passwords).
   - `frontend/.env.example` → `frontend/.env.local`: no secrets.
2. Database: `cd backend`, `npm install`, `npm run db:migrate`, `npm run db:seed`.
3. API: `npm run start:dev` → http://localhost:4000/api/health
4. Frontend: `cd frontend`, `npm install`, `npm run dev` → http://localhost:3000
5. Tests: `cd backend` then `npm test` (unit) and `npm run test:e2e` (integration; migrates the test database first).

## Docs
- [docs/spec.md](docs/spec.md): what we build and the rules
- [docs/plan.md](docs/plan.md): steps and their status
- [docs/decision.md](docs/decision.md): every decision and why
- [docs/learning.md](docs/learning.md): what each problem taught
- [docs/system-design.md](docs/system-design.md): architecture, flows, failures, scaling
