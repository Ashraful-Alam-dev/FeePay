# FeePay: spec

What we build and the rules we follow. The 5 commits and their status are in [plan.md](plan.md); the reasons behind choices are in [decision.md](decision.md).

## Goals
1. A small app that can be explained end to end in 5 minutes.
2. Real backend problems, solved properly. Every concept in the concept map is covered.

## The app
An institute has students in batches. An admin imports students from a CSV file. On the 1st of every month the system creates one invoice per active student. Staff record payments (cash, bKash, Nagad, bank). An unpaid invoice past its due date gets a late fee and a fake reminder (a log line). A dashboard shows totals. **That is the whole product.** If a feature does not teach a concept on the map, it is not built.

## Working rules
1. **Ask, don't assume.** Build only what is written here. If something is unclear, stop, list 2–3 options with a recommendation, and wait. If unsure about a library API, check the docs for the installed version. Never guess.
2. **The owner commits.** The assistant runs only read-only git commands (`status`, `diff`, `log`). There are 5 commits (C1–C5). When one is done: a commit handoff (files changed, test command, Conventional Commit message), then wait for "committed".
3. **Keep it small.** No base classes, no repository layer on top of Drizzle, no event bus, nothing "for later". Each commit leaves the app building with all tests passing.
4. **Log the flow.** `console.log` / Nest `Logger` at key steps so the flow is visible in the terminal.
5. **Each problem:** Explain (what breaks, the fix, its cost) → Build the correct version → Test, including edge cases → Document.
6. **At each commit:** update `README.md` (project overview as of that commit), `plan.md`, `learning.md`, `decision.md`, and `system-design.md` when a flow or failure case changed.

## Working practices (from anindosarker/skills, beginner level)
Four simple practices taken from the [anindosarker/skills](https://github.com/anindosarker/skills) repo. They are written here as plain rules; nothing is installed.

1. **Clarify first** (from `autopilot`, step 1 only). Before a commit's work starts: sum up the work in 5 bullets or fewer, ask every open question at once, and start only after a clear "go".
2. **Goals + Verification** (from `expedition`'s task template). Each commit in `plan.md` lists its Goals and a checklist of facts that can be seen when it is done. A box is ticked only when its check passes.
3. **Naming** (from `naming`). Names for tables, columns, endpoints, files and functions are accurate, short, use common domain words (invoice, ledger, period), and match their neighbours (`students` / `student_code` / `/students`). Pick the clearest name, not the cleverest.
4. **Handoff at the end of a session** (from `write-handoff`). When a work session stops mid-commit, write `docs/handoffs/handoff-YYYY-MM-DD-HHMM.md` with short bullets: *Ask the user first*, *Goal*, *State*, *Gotchas*, *Next steps*, *References*. Link to other docs instead of repeating them; drop empty sections.

## Stack
| Area | Choice |
|---|---|
| Frontend | Next.js (App Router) + TypeScript + Tailwind |
| Backend | NestJS + TypeScript |
| Database | PostgreSQL on **Neon** + Drizzle ORM + drizzle-kit |
| Money | `decimal.js` (never JS floats) |
| Validation | `class-validator` / `class-transformer` |
| Jobs | **BullMQ** via `@nestjs/bullmq` on **Redis Cloud** (redis.io, `ioredis`), in a separate worker process |
| Scheduler | `@nestjs/schedule`, in the worker only; it only adds jobs |
| API cache | `@nestjs/cache-manager`, in-memory |
| Page cache | Next.js `cacheComponents` mode: `'use cache'` + `cacheTag()`, refreshed after a payment (D-018) |
| Tables | **shadcn-table** (TanStack Table, installed with the shadcn CLI), basic features only (see below) |
| Rate limiting | `@nestjs/throttler`, in-memory |
| Uploads | Browser uploads straight to Cloudinary with a signed request made by the backend; private file, random name |
| Tests | Jest against real PostgreSQL (`neondb_test`) and real Redis (test key prefix). No mocks for the database or the queue. |

Nothing is installed locally except Node.js. No Docker, no WSL. Hosted services: Neon (PostgreSQL), Redis Cloud (queues only), Cloudinary (files).

Redis is used **only** for BullMQ, with `maxmemory-policy noeviction` so queued jobs are never dropped. PostgreSQL is the only source of truth: if Redis is wiped, no money data is lost, and the worker rebuilds the queue (job rule 7).

## Architecture: 3 processes
| Process | Does | Never does |
|---|---|---|
| `web` (Next.js) | 4 pages, calls the API | Touches PostgreSQL or Redis |
| `api` (`main.ts`) | HTTP, auth, validation, adds jobs | Runs jobs or cron |
| `worker` (`worker.ts`, no HTTP) | Runs all jobs and all cron | Serves HTTP |

Redis connections differ per process: the worker waits and reconnects (`maxRetriesPerRequest: null`); the API fails fast, so a request returns 503 instead of hanging. Check the BullMQ "Going to production" guide for the installed version.

## Concept map
| # | Concept | Where | Proof (test) |
|---|---|---|---|
| 1 | Money precision | `money.ts`, `numeric(12,2)`, CHECKs | Sums are exact; DB rejects a negative payment |
| 2 | Refresh tokens + secure cookies | Short access JWT + rotating refresh token, both in httpOnly Secure SameSite cookies | Refresh works; a reused old refresh token is rejected and logs the user out |
| 3 | Object-level authorization | Staff see only their batch, filtered in SQL | Batch A staff gets 404 for a batch B student |
| 4 | Indexes and query plans | Student search | EXPLAIN before/after in `learning.md` |
| 5 | Unique constraint as last guard | `UNIQUE (student_id, period)` + `ON CONFLICT DO NOTHING` | Generate twice → same counts |
| 6 | Atomic transaction | Payment + invoice update + ledger row | A failed ledger insert leaves nothing |
| 7 | Race condition / row lock | `SELECT … FOR UPDATE` on invoice | 10 parallel 500 BDT payments on a 1,000 invoice → exactly 2 succeed |
| 8 | Idempotent HTTP | `Idempotency-Key` header + `idempotency_keys` table | Same key twice → one payment, same response |
| 9 | Upload safety | Signed upload, size limit, content check, random name | Fake CSV and oversized file rejected |
| 10 | Async work with a queue | CSV import returns 202, worker does it | Request returns at once; import finishes |
| 11 | At-least-once + idempotent jobs | Import and reminder jobs | Running a job twice changes nothing |
| 12 | Reconciliation (Redis is rebuildable) | Worker start re-adds unfinished work from PostgreSQL | Wiped queue → import still completes |
| 13 | Scheduling + time zones | Cron in `Asia/Dhaka`, "today" computed in code | `2026-12-09T19:30Z` → `2026-12-10` |
| 14 | Cron firing twice | Deterministic jobIds + idempotent SQL | Same run added twice → effect once |
| 15 | Cache invalidation | API cache + Next.js tags on dashboard | Totals fresh right after a payment |
| 16 | Rate limiting | Login and upload | 6th login → 429 with `Retry-After` |
| 17 | Health + observability | `/health`, job logs, `job_runs` | `/health` shows DB and Redis status |
| 18 | Failure modes + scaling | `system-design.md` | Failure table and 5-minute walkthrough |

## Data model (details confirmed in C1)
All ids uuid, every table has `created_at`, money is `numeric(12,2)` in BDT.

- **users**: email unique, password_hash, role (`admin`/`staff`), batch (null for admin)
- **refresh_tokens**: user_id, token_hash, family_id, expires_at, revoked_at
- **fee_plans** (seeded, no UI): name, amount, due_day (1–28), late_fee
- **students**: student_code unique, name, batch, guardian_phone, fee_plan_id, status (`active`/`inactive`)
- **invoices**: student_id, period (1st of month), amount_due, late_fee (0), amount_paid (0), status (`unpaid`/`partial`/`paid`/`overdue`), due_date. `UNIQUE (student_id, period)`, `CHECK (amount_paid <= amount_due + late_fee)`
- **payments**: invoice_id, amount `CHECK (> 0)`, method (`cash`/`bkash`/`nagad`/`bank`), idempotency_key unique, recorded_by
- **ledger_entries** (append-only): student_id, invoice_id, payment_id (null), type (`invoice`/`payment`/`late_fee`), signed amount, balance_after
- **idempotency_keys**: PK (user_id, key), request_hash, response jsonb, status (`in_progress`/`done`)
- **import_jobs**: file_id (Cloudinary public id), status (`queued`/`processing`/`done`/`failed`), total_rows, processed_rows, failed_rows, errors jsonb (first 100 bad rows), error text, created_by, finished_at
- **reminders_log**: invoice_id, sent_on (date). `UNIQUE (invoice_id, sent_on)`
- **job_runs**: name, run_key (the jobId), attempt, started_at, finished_at, rows_affected, status (`running`/`done`/`failed`), error
- **audit_log**: actor_id (no FK, null for the system), actor (short name), action, outcome (`success`/`failed`), message (one plain sentence), target_id, ip (D-025)

## Jobs: the rules
**Queues and jobs (only these):**
| Queue | Job | Payload | jobId | Real duplicate guard |
|---|---|---|---|---|
| `imports` | `import-students` | `{ importJobId }` | `import-<id>` | Upsert by `student_code`; skip if row is `done` |
| `scheduled` | `generate-invoices` | `{ period }` | `invoices-2026-12` | `UNIQUE (student_id, period)` |
| `scheduled` | `apply-late-fees` | `{ today }` | `late-fees-2026-12-10` | Only `unpaid`/`partial` rows change |
| `scheduled` | `send-reminders` | `{ today }` | `reminders-2026-12-10` | `UNIQUE (invoice_id, sent_on)` |

1. **Job ids** use `-`, never `:`, and are never digits only. A jobId only blocks duplicates while the job is still in Redis. The database constraint is the real guard.
2. **Payloads hold ids and dates only.** The processor reads current data from PostgreSQL.
3. **Every processor is safe to run twice** (BullMQ is at-least-once). For each one, `learning.md` says: the side effect, what makes a 2nd run a no-op, and the test.
4. **Defaults** (in `BullModule.forRoot`): `attempts: 3`, exponential backoff from 5 s, keep completed jobs 7 days, keep failed jobs, concurrency 1. `UnrecoverableError` for errors a retry can't fix (row or file missing). A final failure is never silent: `import_jobs.status = 'failed'` or a `failed` row in `job_runs`.
5. **Long jobs:** stream the CSV, 500 rows per batch, `await` the DB between batches, so the event loop stays free and the job lock is renewed. Changing `lockDuration` is a decision.
6. **Progress lives in PostgreSQL**, not in BullMQ. The `/jobs` page polls the API.
7. **Reconcile on worker start:** re-add imports that are `queued`/`processing`, this month's `generate-invoices` and today's `apply-late-fees`. PostgreSQL is the to-do list; Redis is the delivery van.
8. **API adding a job:** save row as `queued` → add job → return 202. If Redis is down, mark the row `failed` ("queue unavailable, please upload again") and return 503.
9. **Shutdown:** on SIGTERM the worker stops taking jobs, lets active jobs finish, then exits.
10. **Logs:** every job start/finish/fail with queue, jobId, attempt, duration.
11. **Tests** use a separate BullMQ key prefix, because the free Redis Cloud database has only one logical database.

## Scheduler: the rules
- `ScheduleModule.forRoot()` only in the worker.
- Crons (all `timeZone: 'Asia/Dhaka'`): `monthly-invoices` `0 6 1 * *`; `late-fees` `0 1 * * *`; `reminders` `0 9 * * *`.
- A cron handler only: computes the Dhaka date key → adds one job → logs it.
- "Today" comes from one helper (`dhakaToday()`, `dhakaMonthStart()`) built on `Intl.DateTimeFormat`. Dates go to SQL as parameters; never `CURRENT_DATE`. Processors use the date in the payload.
- The 3 scheduled processors write one `job_runs` row per attempt.
- Missed runs: invoices and late fees are covered by worker-start catch-up; a missed reminder day is skipped (documented).
- Two workers = every cron fires twice. Protected by jobId + idempotent SQL. `decision.md` compares the proper fixes (BullMQ Job Schedulers, a lock, one scheduler process).
- Tests never wait for real time: call the processor with a fixed date.

## Business rules
- **Late fee:** one statement: set `status='overdue'`, `late_fee = plan.late_fee` where status is `unpaid`/`partial` and `due_date < $today`, and insert the `late_fee` ledger rows in the same transaction.
- **Paying an overdue invoice:** it stays `overdue` until fully paid, then `paid`. Never back to `partial` (or the fee would be added again).
- **Reminder:** in one transaction, insert `reminders_log … ON CONFLICT DO NOTHING RETURNING id`. No row → already sent, stop. Row → write the log line, commit. If the sender throws, the row rolls back and the retry sends again (at-least-once).

## Auth and cookies
- Login returns two httpOnly, `Secure`, `SameSite=Lax` cookies: access JWT (15 min) and refresh token (7 days, `Path=/auth/refresh`).
- Refresh rotates the token: the old one is revoked, a new one is issued. A revoked token used again = theft → revoke the whole family.
- Logout revokes the refresh token and clears both cookies.
- Browsers treat `localhost` as secure, so `Secure` cookies work in local dev without HTTPS.

## Uploads (Cloudinary)
1. Browser asks the API for a signature. The API signs a random `public_id`, `type: authenticated` (private), `resource_type: raw`, with a short expiry.
2. Browser uploads the file directly to Cloudinary.
3. Browser calls `POST /imports` with the `public_id`. The API checks the file exists and is ≤ 5 MB (via Cloudinary's API) and that the header row is the expected CSV header, then creates `import_jobs` and adds the job.
4. The worker downloads the file with a signed URL and streams it.

## Tables (shadcn-table, basic use only)
| Page | Table | Features used |
|---|---|---|
| `/students` | Students | Server-side pagination and global search (the API does the work, concept 4); loading and empty states |
| `/students/[id]` | Invoices, Ledger | Client-side sorting only (a student has few rows) |
| `/jobs` | Scheduler runs | Client-side sorting only |

Not used: editing, grouping, virtualization, row selection, column drag-and-drop, pinning, extra locales. Row data passed to the table must be stable (fetched on the server or memoized).

## Pages (4)
`/login`, `/students` (list, search, import), `/dashboard` and `/staff` (admin only: totals and staff collection performance; D-027), `/students/[id]` (invoices, ledger, payment form), `/jobs` (import progress, scheduler runs), `/audit` (admin only: who did what, done or failed; D-025).

## Out of scope
Parent portal, OTP, real SMS/email, PDF receipts, reports, Bull Board, deployment, multi-tenancy, payment gateways, fee-plan UI, cleanup job.
