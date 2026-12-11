# FeePay: system design

Short enough to read in 10 minutes. Every claim points at the code or test that proves it (checked 2026-12-11).

## 1. The app in one paragraph
An institute groups its students into batches. An admin imports students from a CSV file. On the 1st of every month the system creates one invoice per active student. Staff record payments (cash, bKash, Nagad, bank). An invoice that is not paid on time gets a late fee and a fake reminder (a log line). A dashboard shows totals. Only Node.js runs locally; PostgreSQL (Neon), Redis (Redis Cloud, queues only) and file storage (Cloudinary) are hosted. Every feature exists to teach one backend concept: money precision, transactions, row locks, idempotency, authorization, safe uploads, background jobs, scheduling, caching, rate limiting and failure handling.

## 2. Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, httpOnly cookies| W[web: Next.js]
  W -->|REST| A[api: NestJS main.ts]
  B -->|signed upload| C[(Cloudinary: private CSV files)]
  A -->|SQL| P[(PostgreSQL on Neon: source of truth)]
  A -->|add jobs, fail fast| R[(Redis Cloud: BullMQ queues only)]
  WK[worker: NestJS worker.ts + cron] -->|take jobs, wait + reconnect| R
  WK -->|SQL| P
  WK -->|download CSV| C
```

| Data | Owner (source of truth) | Others may |
|---|---|---|
| Users, refresh tokens, students, invoices, payments, ledger | PostgreSQL | api reads/writes; worker writes invoices, late fees, students (import) |
| Import progress, scheduler run history, reminders sent | PostgreSQL | web reads via api |
| Queued and running jobs | Redis Cloud | can be rebuilt from PostgreSQL on worker start |
| Uploaded CSV files | Cloudinary | worker reads |
| Dashboard cache, rate-limit counters | api process memory | lost on restart; no harm |
| Page cache (`'use cache'`, per user) | web process memory | refreshed by `updateTag` after a payment |

## 3. Flows

### Record a payment (C3)
```mermaid
sequenceDiagram
  actor S as Staff
  participant W as web (server action)
  participant A as api PaymentsService
  participant P as PostgreSQL
  S->>W: Record payment (form keeps one Idempotency-Key)
  W->>A: POST /api/payments, Idempotency-Key, access cookie
  A->>P: INSERT idempotency_keys ON CONFLICT DO NOTHING
  alt key exists
    P-->>A: existing row
    A-->>W: done → stored response · running → 409 · other body → 422
  else key claimed
    A->>P: BEGIN
    A->>P: SELECT invoice … FOR UPDATE (batch in WHERE)
    Note over A,P: a parallel payment on this invoice waits here
    A->>P: INSERT payment, UPDATE invoice, INSERT ledger, key = done + response
    A->>P: COMMIT (any error → ROLLBACK + delete key)
    A->>A: delete dashboard cache keys (after commit)
    A-->>W: 201 {payment, invoice}
    W->>W: updateTag("student:id"), updateTag("dashboard")
  end
  W-->>S: page re-rendered with the new balance (no optimistic update)
```

### CSV import (C4)
```mermaid
sequenceDiagram
  actor Ad as Admin
  participant A as api
  participant C as Cloudinary
  participant P as PostgreSQL
  participant R as Redis (BullMQ)
  participant WK as worker
  Ad->>A: POST /api/imports/sign
  A-->>Ad: signature for random private public_id
  Ad->>C: upload file (never passes through the api)
  Ad->>A: POST /api/imports {fileId}
  A->>C: size ≤ 5 MB? first 64 KB: text + exact header?
  A->>P: INSERT import_jobs (queued)
  A->>R: add import-students, jobId import-<id>
  A-->>Ad: 202 (Redis down → row failed, 503)
  WK->>R: take job
  WK->>C: signed URL, stream CSV
  loop every 500 rows
    WK->>P: upsert students by student_code, save progress
  end
  WK->>P: status done (last failed attempt → failed)
  Ad->>A: /jobs polls GET /api/imports every 2 s
```

### Nightly late fee (C4)
```mermaid
sequenceDiagram
  participant Cr as cron 01:00 Asia/Dhaka (worker)
  participant R as Redis (BullMQ)
  participant WK as ScheduledProcessor
  participant P as PostgreSQL
  Cr->>Cr: today = dhakaToday()
  Cr->>R: add apply-late-fees {today}, jobId late-fees-<today>
  Note over Cr,R: a 2nd worker's add is ignored (same jobId)
  WK->>R: take job
  WK->>P: INSERT job_runs (running, attempt n)
  WK->>P: one statement: UPDATE unpaid/partial past due → overdue + fee, INSERT late_fee ledger rows
  WK->>P: job_runs done, rows_affected (error → failed + retry with backoff)
```

## 4. Failure table
| What fails | What happens | Why no money is lost | Proof |
|---|---|---|---|
| Redis is wiped | Queued jobs vanish. New imports get 503 while it is down. | Money is only in PostgreSQL. The worker re-adds unfinished imports, this month's invoices and today's late fees on start. | `imports.e2e-spec`: queue wiped → import completes |
| Worker crashes mid-import | BullMQ marks the job stalled and retries it (or reconcile re-adds it). | Upsert by `student_code`; counters restart at 0. | `imports.e2e-spec`: forced re-run → same 5 students |
| Payment double-clicked / retried | Second request returns the stored response (or 409 while the first runs). | Idempotency key claimed with `ON CONFLICT`; one payment row. | `payments.e2e-spec`: same key twice; simultaneous |
| Two payments at once | The second waits on the row lock, then sees the new balance. | `FOR UPDATE` + CHECK `amount_paid <= due + fee`. | 10 × 500 on 1,000 → 2 succeed |
| Ledger insert fails | Whole payment rolls back; key freed for retry. | One transaction. | `LedgerWriter` that throws → nothing saved |
| Cron fires in two workers | Second add ignored; if it ran anyway, SQL matches nothing. | jobId + idempotent SQL (D-022). | `scheduler.e2e-spec` + manual two-worker check |
| A job fails 3 times | Stays in BullMQ's failed set. | `job_runs` row `failed` with the error; import row `failed`. Never silent. | `scheduler.e2e-spec`: failed attempt recorded |
| Reminder sender fails | The `reminders_log` row rolls back with it; the retry sends. | At-least-once: may send twice after a crash, never zero. | fail once → one row after retry |
| API restarts | Cache and rate-limit counters are empty. | Cache is rebuilt from PostgreSQL; counters restart (a few extra login tries). | by design (D-004) |
| Worker changes data (import, late fees) | Dashboard may lag up to 10 min (API cache) / a few min (web cache). | Totals are only a view; the ledger and invoices are always current. | known trade-off, `learning.md` |
| An audit row can't be saved | The action still succeeds; the server logs a warning. | Audit rows are best effort, except the payment's, which commits with the payment (D-025). | `audit.e2e-spec` covers the happy path |
| PostgreSQL is down | Everything returns errors; `/api/health` → 503. Single point of failure. | Nothing is written, so nothing is half-written. | `health.e2e-spec` (up case) |

## 5. Guarantees
- **Transactions:** payment = one transaction (`PaymentsService.record`). Invoice generation, late fees: one SQL statement each (atomic). Reminder: one transaction per invoice (log row + send).
- **Exactly once in effect:** invoice per (student, month) by `UNIQUE`; payment per Idempotency-Key by the `idempotency_keys` primary key and `payments.idempotency_key UNIQUE`; late fee once per invoice by the status filter; reminder once per (invoice, day) by `UNIQUE`; student once per `student_code`.
- **At least once:** every job (BullMQ), and the fake SMS.
- **Never:** overpaid invoice, negative or zero payment (CHECKs); staff reading another batch (SQL `WHERE`).

## 6. Numbers (5,000 students)
- Invoices: 5,000 / month → 60,000 / year.
- Payments: ~1.5 per invoice → ~7,500 / month, ~250 / day, a peak of maybe 50 / hour around the due date. One locked row per payment: no contention problem.
- Ledger: invoice + payments + some late fees ≈ 150,000 rows / year; 10 years is 1.5 M rows. Indexed by `(student_id, created_at)`; no partitioning needed (D-007).
- CSV: 5,000 rows × ~60 bytes ≈ 300 KB, far under the 5 MB limit. 500 rows per batch = 10 round trips to Neon (~60 ms each), a few seconds in total, and the event loop is free between batches.
- Late-fee and invoice jobs: one statement over ≤ 5,000 rows: well under a second.
- Student search: index scans (see `learning.md`); the list is paged at ≤ 100 rows.

## 7. Scaling path
| Change | What breaks | Fix we would make | Cost |
|---|---|---|---|
| 2+ API instances | In-memory cache and rate limits are per instance (stale dashboard, limits × N). | Move both to Redis (`INCR`/`EXPIRE`, cache-manager Redis store). | Redis becomes part of the request path. |
| 2+ web instances | Each has its own `'use cache'` store; `updateTag` reaches only one. | Shared cache handler (`cacheHandlers`, distributed tags). | A shared store and its latency. |
| 2+ workers | Every cron fires N times (already harmless). | BullMQ Job Schedulers (D-022). | Schedule lives in Redis. |
| 10× data | Bigger ledger and student scans. | Indexes already cover search; partition ledger by year past tens of millions. | Partition maintenance. |
| Too many DB connections | 10 per process × processes > Neon limit. | Neon pooler endpoint (PgBouncer) for the api; direct URL only for migrations. | Session features (`SET`) need care. |
| Read-heavy dashboard | Cache misses every 10 min per batch. | Longer TTL or a summary table updated in the payment transaction. | More write work per payment. |

## 8. What production would add
- Alerts on failed jobs and on `/api/health` (the data is already in `job_runs` and logs).
- Backups and point-in-time restore (Neon has it; test a restore).
- Redis with persistence (AOF) and `noeviction` (D-003 found `volatile-lru`, no AOF) and TLS (`rediss://`).
- Payment gateway (bKash/Nagad) webhooks, verified and idempotent by the gateway's transaction id.
- Real SMS with the provider's idempotency key, so a retry can't send twice.
- A cleanup job for orphan Cloudinary uploads (signed but never imported).
- HTTPS everywhere and a real domain (Secure cookies need it outside localhost).
- Structured logs with a request id across web → api → worker.

## 9. Explain it in 5 minutes
1. **What it is (30 s).** Students in batches, monthly invoices, staff record payments, late fees and reminders run at night, a dashboard. Three processes: Next.js web, NestJS api, NestJS worker. PostgreSQL is the only source of truth; Redis only carries jobs.
2. **Money (1 min).** `numeric(12,2)` and decimal.js, never floats; CHECKs in the DB. A payment is one transaction with a row lock, so 10 parallel 500 BDT payments on a 1,000 BDT invoice give exactly 2 successes. An Idempotency-Key makes a double-click or retry a no-op. Everything that changes money writes an append-only ledger row.
3. **Who sees what (45 s).** Short access JWT + rotating refresh token in httpOnly cookies; reuse of an old refresh token logs the thief and the user out. Staff see only their batch because the batch is in every SQL query; another batch's student is a 404.
4. **Background work (1 min 15 s).** Import returns 202; the worker streams the CSV in batches of 500 and writes progress to PostgreSQL. Cron runs in Dhaka time and only adds jobs with dated ids. Every job is safe to run twice: unique constraints, status filters, upserts. If Redis is wiped, the worker re-adds unfinished work from PostgreSQL on start.
5. **Speed (45 s).** Student search uses prefix indexes (plans in `learning.md`). Dashboard is cached for 10 minutes in the API and per user in Next.js, and the payment clears both after commit.
6. **Limits (45 s).** In-memory cache and rate limits assume one API instance; cron assumes one worker (harmless but wasteful with two); PostgreSQL is the single point of failure. The scaling table says what we'd change first: Redis for shared state, Job Schedulers for cron, the Neon pooler for connections.

### Not proven by an automated test
- The browser flows (login, search, paging, import via real Cloudinary, payment) were checked by hand on 2026-12-11, not by an automated UI test.
- The session renew route (`/api/auth/renew`) was checked with curl, not by a test.
- "Two workers → one run per run_key" was checked by hand (the cron-dedup part has a test).
- Clean shutdown on SIGTERM (finish the active job) relies on Nest + BullMQ defaults; not tested.
