# FeePay

A small fee-collection app for an institute, built as a backend learning project: money correctness, transactions, row locks, idempotency, authorization, safe uploads, background jobs, scheduling, caching and rate limiting.

> This file describes the project **as of the latest commit**.

## Current state
**All 5 commits (C1–C5) are built and ready to commit** (see [docs/plan.md](docs/plan.md)). All decisions in [docs/decision.md](docs/decision.md) are accepted.

## What works
- **Login** with a 15-minute access JWT and a rotating 7-day refresh token, both httpOnly cookies; reuse of an old refresh token logs everyone in that session out. 5 login attempts per 15 minutes.
- **Students** (`/students`): server-side search and paging (shadcn-table), staff see only their batch, CSV import (admin).
- **Student page** (`/students/[id]`): invoices, ledger, payment form with an Idempotency-Key; a bKash/Nagad/bank screenshot only fills in the amount, method and TrxID, and staff submit the payment themselves. Only staff record payments; admins see a note instead of the form. Admins can make a student active or inactive.
- **Admin only:** Dashboard (`/dashboard`), Staff performance (`/staff`, collection rate per staff and batch), Audit log (`/audit`).
- **Staff home** (`/collect`, "My collections"): today's and this month's collections, batch rate and rank, and who still owes, with Call / Remind guardian / Collect. Staff record payments and add invoices; the admin oversees.
- **Jobs** (`/jobs`): import progress (polled every 2 s) and scheduler run history.
- **Worker**: CSV import (streamed, 500 rows per batch), monthly invoices, nightly late fees, daily reminders (a log line), all in Asia/Dhaka time and safe to run twice. Unfinished work is re-added from PostgreSQL on start.
- **Tests**: 19 unit + 45 integration tests against real PostgreSQL (`neondb_test`) and Redis (test key prefix).

## Stack
Next.js 16 (`cacheComponents`) · shadcn-table · NestJS 12 · PostgreSQL (Neon) + Drizzle · BullMQ on Redis Cloud · Cloudinary · Jest.
Only Node.js is installed locally; everything else is hosted.

## Run it
Needs Node.js 22+.

1. Env files, one per app (never commit the real ones):
   - `backend/.env.example` → `backend/.env`: all secrets (database, Redis, JWT, Cloudinary, seed passwords). Used by the API and the worker.
   - `frontend/.env.example` → `frontend/.env.local`: only `API_URL` (server-side; the browser calls `/api/*` on the web app, which proxies it).
2. Database, once: `cd backend`, `npm install`, `npm run db:migrate`, `npm run db:seed` (logins: `admin@feepay.com`, and `staff.a@`, `staff.b@`, `staff.c@feepay.com` for batches A, B and C, passwords from `backend/.env`. The seed also writes three months of invoices and payments with a different pay rate per batch, but only into an empty invoices table; `npm run db:seed -- --fresh` empties the dev database first).
3. Three terminals:
   - API: `cd backend` then `npm run start:dev` → http://localhost:4000/api/health
   - Worker: `cd backend` then `npm run start:worker:dev`
   - Web: `cd frontend`, `npm install`, `npm run dev` → http://localhost:3000
4. Tests: `cd backend` then `npm test` (unit) and `npm run test:e2e` (integration; applies migrations to the test database first).

To create this month's invoices by hand (admin): `POST /api/invoices/generate?period=2026-12-01`. The worker also does it on the 1st at 06:00 Dhaka time and on every start.

## Docs
- [docs/spec.md](docs/spec.md): what we build and the rules
- [docs/plan.md](docs/plan.md): commits and their status
- [docs/decision.md](docs/decision.md): every decision and why
- [docs/learning.md](docs/learning.md): what each problem taught, with proofs
- [docs/system-design.md](docs/system-design.md): architecture, flows, failures, numbers, scaling, 5-minute walkthrough
