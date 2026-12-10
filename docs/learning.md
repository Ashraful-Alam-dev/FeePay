# FeeFlow Lite: learning notes

One section per problem we solve, written in my own words where possible. Each section is 10–20 lines.

Template:

```
## Problem: <name> (commit CN)
**The problem:** what goes wrong in real life without this technique.
**The solution:** the technique and why it works.
**Proof:** which tests show it.
**Trade-offs:** what the fix costs.
**Remember:** one-line takeaway.
```

For every job processor, also write: (1) its side effect, (2) what makes a second run change nothing, (3) the test that proves it.

---

## Problem: money that adds up (C1)
**The problem:** JavaScript numbers are binary floats: `0.1 + 0.2 = 0.30000000000000004`. Three payments of 333.33 can sum to 999.9899999.
**The solution:** money is `numeric(12,2)` in PostgreSQL, a string at every edge ("500.50"), and a `Decimal` (decimal.js) only while doing math in `money.ts`. node-postgres already returns `numeric` as a string. CHECK constraints (`amount > 0`, `amount_paid <= amount_due + late_fee`) stop bad values even if the code has a bug.
**Proof:** `money.spec.ts`; `money-db.e2e-spec.ts` (3 × 333.33 = 999.99 in SQL and in code; negative, zero and overpaid rejected by the DB).
**Trade-offs:** every money value must go through `money.ts`; the frontend does its little math in integer paisa (BigInt).
**Remember:** money is never a JS number.

## Problem: staying logged in safely (C2)
**The problem:** a long-lived token in `localStorage` can be stolen by any XSS and used for weeks.
**The solution:** a 15-minute access JWT and a 7-day random refresh token, both in httpOnly + Secure + SameSite=Lax cookies (JS can't read them; cross-site POSTs don't carry them). Only the SHA-256 of the refresh token is stored. Every refresh **rotates** it; a revoked token used again means someone kept a copy, so the whole family is revoked. The refresh cookie's path is `/api/auth`, so other requests never carry it.
**Proof:** `auth.e2e-spec.ts`: cookie flags, wrong password, expired access token, rotation, reuse → family revoked, logout.
**Trade-offs:** a refresh table and a renew route (D-021); a stolen *access* token still works for up to 15 minutes.
**Remember:** short access, rotating refresh, detect reuse.

## Problem: staff must see only their batch (C2)
**The problem:** checking permissions in the controller or hiding rows in the UI is easy to forget on one route.
**The solution:** the batch is part of the SQL `WHERE` of every student, invoice, ledger, dashboard and payment query (`batchScope(user)`: null for admin). Another batch's student is a 404, not a 403, so we don't even confirm it exists.
**Proof:** `students.e2e-spec.ts` (404 for a batch B student, list and search never include batch B); `payments.e2e-spec.ts` (paying a batch B invoice → 404).
**Remember:** authorization belongs in the query, not around it.

## Problem: search that stays fast (C2)
**The problem:** `WHERE lower(name) LIKE 'raf%'` reads every row without an index. 20,000 students is fine; 2 million is not.
**The solution:** btree indexes on `lower(name) text_pattern_ops` and `lower(student_code) text_pattern_ops` (pattern ops let a btree answer a prefix LIKE in any collation), plus `(batch, name, id)` for the staff list. Search is prefix-only ("Raf" finds "Rafi"), which is what an index can do.
**Proof:** EXPLAIN ANALYZE on 20,000 fake students in `neondb_test` (migration `0001_student_search_indexes`):

| Query | Before | After |
|---|---|---|
| staff batch A, search "rafi a" | Seq Scan, 19,500 rows removed, 2.28 ms | BitmapAnd of name index + batch index, 1.47 ms |
| admin, search code "s-0123" | Seq Scan, 19,990 rows removed, 5.54 ms | BitmapOr of code + name index, 0.28 ms |
| count for staff batch A, "rafi a" | Seq Scan, 2.16 ms | Bitmap Heap Scan, 0.64 ms |

At this size the gain is small because the table fits in memory; the point is the plan shape: the scan no longer grows with the table.
**Trade-offs:** 3 indexes to update on every insert; "contains" search (`%raf%`) would need a trigram index instead.
**Remember:** read the plan, not the timing.

## Problem: generating invoices twice (C3)
**The problem:** the button, the cron, a retry and a second worker can all generate the same month.
**The solution:** `UNIQUE (student_id, period)` plus `INSERT … ON CONFLICT DO NOTHING RETURNING`, with the ledger rows inserted from that `RETURNING` in the same statement. A second run inserts nothing, so it also writes no ledger rows.
**Proof:** `payments.e2e-spec.ts`: generate twice → 2 then 0; 3 at the same moment → 2 invoices, 2 ledger rows.
**Remember:** the constraint is the real guard; the code just reports what happened.

## Problem: a payment half-saved (C3)
**The problem:** payment inserted, then the ledger insert fails: the invoice says paid, the ledger disagrees.
**The solution:** one transaction: lock invoice → insert payment → update invoice → insert ledger → mark idempotency key done. Any error rolls back all of it; the key is then deleted so the client may retry.
**Proof:** `payments.e2e-spec.ts` replaces `LedgerWriter` with one that throws: no payment, invoice unchanged, no key left.
**Remember:** things that must change together go in one transaction.

## Problem: two payments at the same moment (C3)
**The problem:** two cashiers each read "1,000 owed", each accept 1,000: 2,000 collected on a 1,000 invoice.
**The solution:** `SELECT … FOR UPDATE OF i` on the invoice row inside the transaction. The second payment waits until the first commits, then reads the new balance.
**Proof:** 10 parallel 500 BDT payments on a 1,000 BDT invoice → exactly 2 × 201 and 8 × 400; total paid 1,000.00.
**Trade-offs:** payments on the same invoice run one at a time (fine: it's one student).
**Remember:** read-then-write needs a lock or a constraint.

## Problem: the double-click and the retry (C3)
**The problem:** a timeout makes the cashier click again; the first request actually succeeded.
**The solution:** the form makes one `Idempotency-Key` (`crypto.randomUUID()`) per payment and reuses it on retry. The API claims the key with `INSERT … ON CONFLICT DO NOTHING`: done → return the stored response; still running → 409; same key, different body → 422.
**Proof:** `payments.e2e-spec.ts`: same key twice → one payment, identical body; different body → 422; two simultaneous → one payment.
**Remember:** the client names the operation; the server remembers the answer.

## Problem: fast dashboard, never stale after a payment (C3)
**The problem:** totals are expensive; a cached total that ignores a new payment looks like lost money.
**The solution:** API: cache-aside in memory for 10 minutes; the payment deletes the keys **after** COMMIT (deleting before lets a parallel reader cache the old value again). Web: `'use cache'` + `cacheTag('dashboard')` / `student:<id>`; the payment server action calls `updateTag()` for both, so the re-rendered page shows the new balance.
**Proof:** `payments.e2e-spec.ts` (second read has the same `computedAt`; after a payment it is new and correct); checked in the browser.
**Trade-offs:** imports and nightly jobs run in the worker and can't clear the API's memory, so totals may lag up to 10 minutes after them.
**Remember:** invalidate after commit, from the place that changed the data.

## Problem: slow work in an HTTP request (C4)
**The problem:** importing 5,000 rows in the request times out and ties up the API.
**The solution:** the API checks the file, saves `import_jobs` as `queued`, adds a BullMQ job and returns **202**. The worker streams the CSV (500 rows per batch, an `await` between batches so the job lock is renewed) and writes progress to PostgreSQL; `/jobs` polls it. If Redis is down: row marked `failed`, 503.
**Proof:** `imports.e2e-spec.ts`; checked in the browser with a real Cloudinary upload.
**Remember:** accept fast, work later, report progress from the database.

## Problem: every job may run twice (C4)
BullMQ delivers at least once (retries, stalled jobs, two workers). For each processor:

| Job | Side effect | Why a 2nd run changes nothing | Test |
|---|---|---|---|
| `import-students` | upsert students | skips if the row is `done`; upsert by `student_code` | imports: run again and force re-run → still 5 students |
| `generate-invoices` | invoices + ledger rows | `UNIQUE (student_id, period)` + `ON CONFLICT DO NOTHING` | scheduler: processor run twice → 2 then 0 |
| `apply-late-fees` | overdue + fee + ledger row | only `unpaid`/`partial` rows match; afterwards they are `overdue` | scheduler: late fees twice → fee once |
| `send-reminders` | reminders_log row + "SMS" | `UNIQUE (invoice_id, sent_on)`; insert-then-send in one transaction | scheduler: fail once → one row after retry; 3rd run sends 0 |

**Remember:** design the job so running it again is boring.

## Problem: Redis loses the queue (C4)
**The problem:** the free Redis has no persistence; a restart loses queued jobs.
**The solution:** PostgreSQL is the to-do list. On every start the worker re-adds imports that are `queued`/`processing`, this month's invoices and today's late fees. Same jobIds and idempotent processors make re-adding harmless.
**Proof:** `imports.e2e-spec.ts`: queue wiped after the 202 → a new worker finishes the import.
**Remember:** the queue is a delivery van, not a warehouse.

## Problem: "today" in Dhaka (C4)
**The problem:** Neon's session time zone is UTC; `CURRENT_DATE` at 01:00 in Dhaka is still yesterday, so late fees would be a day late.
**The solution:** `dhakaToday()` with `Intl.DateTimeFormat` in `Asia/Dhaka`; the date goes into the job payload and SQL as a parameter. Cron runs with `timeZone: 'Asia/Dhaka'`.
**Proof:** `dates.spec.ts` and `scheduler.e2e-spec.ts`: `2026-12-09T19:30Z` → `2026-12-10`; at `2026-11-10T19:30Z` the fee due on the 10th is applied although the DB session is in UTC.
**Remember:** compute the business date once, pass it everywhere.

## Problem: cron fires in every worker (C4)
**The problem:** two workers = two late-fee runs per night.
**The solution:** deterministic jobIds (`late-fees-2026-12-11`) so the second add is ignored, plus idempotent SQL for when it isn't. Proper fixes compared in D-022.
**Proof:** `scheduler.e2e-spec.ts` (two adds → one job); by hand: two workers → one `job_runs` row per run key.
**Remember:** name the run, then let the name deduplicate it.

## Problem: password guessing (C2)
**The problem:** unlimited login attempts let a script try thousands of passwords.
**The solution:** 5 attempts per 15 minutes per IP, then 429 with `Retry-After` (own guard, D-020). scrypt makes each guess slow too.
**Proof:** `auth.e2e-spec.ts`: the 6th attempt → 429 with `Retry-After`.
**Remember:** make guessing slow and limited.

## Problem: knowing what happened (C1, C4)
**The solution:** `/api/health` checks PostgreSQL and Redis (503 if either is down). Every job logs start/done/failed with queue, jobId, attempt and duration. Each scheduled attempt writes a `job_runs` row, shown on `/jobs`; a final import failure sets `import_jobs.status = 'failed'`.
**Proof:** `health.e2e-spec.ts`; `scheduler.e2e-spec.ts` (one row per attempt, failed attempt recorded with its error).
**Remember:** a failure nobody can see is the worst kind.

