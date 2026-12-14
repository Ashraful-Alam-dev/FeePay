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
- **Expenses** (`/expenses`): staff submit bills with up to 5 receipts; the admin approves, rejects or marks them paid; recurring bills are added each month. Soft delete only.
- **Fee reminders** (`/reminders`): an outbox of SMS reminders (3 days before, on the due date, 7 days after), each sent once, retried 3 times, with a monthly quota. SMS is logged, not sent.
- **Payroll** (`/payroll`, admin): employees (fixed, per class, per hour), a monthly sheet, "Run payroll" in the background with a payslip PDF each, and "Send payslips" by email through Brevo (now or scheduled).
- **Finance reports** (`/reports`, admin): income vs expense, profit/loss, revenue per batch, defaulters; full CSV/PDF reports built in the background.
- **Refunds and voids** (student page, admin): every change is audited with before/after values, shown in the audit log.
- **Jobs** (`/jobs`): every background job with live progress (SSE, polling fallback), the queues in Redis (admin), the cron schedule with "Run now", and CSV imports. A bell shows finished jobs; failed ones can retry only their failed items.
- **Worker**: CSV import, monthly invoices (1st, 06:00), late fees (01:00), fee reminders (08:00), recurring bills and a payroll draft (1st), bills-due-soon alerts (09:00), weekly cleanup (Sunday 03:00). All times are Asia/Dhaka. Each cron run takes a Redis lock and is safe to run twice.
- **Tests**: unit tests (including the payroll calculation) and integration tests against real PostgreSQL (`neondb_test`) and Redis (test key prefix), covering idempotency, job retries, payroll, reminders, expenses, refunds and reports.

## Stack
Next.js 16 (`cacheComponents`) · shadcn-table · NestJS 12 · PostgreSQL (Neon) + Drizzle · BullMQ on Redis Cloud · Cloudinary · Jest.
Only Node.js is installed locally; everything else is hosted.

## Run it
Needs Node.js 22+.

1. Env files, one per app (never commit the real ones):
   - `backend/.env.example` → `backend/.env`: all secrets (database, Redis, JWT, Cloudinary, seed passwords, and optionally `BREVO_API_KEY` + `MAIL_FROM_EMAIL` for payslip emails). Used by the API and the worker.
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
