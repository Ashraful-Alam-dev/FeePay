# FeeFlow Lite: plan

**5 commits.** Each commit is one working step: it builds, and all its tests pass. The assistant never commits; you commit and then say "committed".

Each commit is written as **Goals** (what we build) and **Verification** (facts that can be checked when it is done). Tick a box when its check passes.

Status values: `not started` · `in progress` · `ready for commit` · `committed`

---

## C1. Foundation: skeleton, config, schema, money (`ready for commit`) · concepts 1, 17
**Goals**
- Skeleton: `backend/` (NestJS), `frontend/` (Next.js + Tailwind), docs, `.gitignore`, one `.env.example` per app. *(done)*
- Config module reads and validates env vars at startup. `GET /health` reports PostgreSQL and Redis status.
- Drizzle schema for every table (details confirmed with you first), first migration, seed: 2 fee plans, 1 admin, 1 staff user for batch A.
- Jest integration harness on `neondb_test` and Redis Cloud (test key prefix), resetting tables and test queues between tests.
- `money.ts` on `decimal.js`; DB CHECK constraints.

**Verification**
- [x] Both apps start and show their default pages.
- [x] The API refuses to start with a missing variable; `/health` shows DB and Redis status.
- [x] Migrate + seed run cleanly on an empty database.
- [x] Partial payments + late fees add up exactly; the DB rejects a negative payment.

---

## C2. Access: auth, students, first pages (`not started`) · concepts 2, 3, 4, 16
**Goals**
- Login → access JWT (15 min) + refresh token (7 days), both httpOnly, Secure, SameSite=Lax cookies. Refresh rotates the token; reuse of a revoked token revokes the whole family. Logout. Role guard.
- `@nestjs/throttler`: 5 login attempts per 15 min.
- Students API: list with search and server-side pagination, create, edit, deactivate. Batch filter inside the SQL query. Only the indexes the list query uses; EXPLAIN before/after in `learning.md`.
- `/login` page. How cookies flow from web to API is asked first.
- `/students` page with **shadcn-table** (server-side pagination + search), loading, empty and error states.

**Verification**
- [ ] Tests: valid login, wrong password, expired access token, refresh works, reused refresh token rejected, 6th login → 429 with `Retry-After`.
- [ ] Batch A staff gets 404 for a batch B student.
- [ ] EXPLAIN before/after is in `learning.md`.
- [ ] Login, search and paging work in the browser.

---

## C3. Money: invoices, payments, detail page, cache (`not started`) · concepts 5, 6, 7, 8, 15
**Goals**
- Invoice generation service + `POST /invoices/generate?period=`: `UNIQUE (student_id, period)`, `INSERT … ON CONFLICT DO NOTHING RETURNING`, one ledger row per new invoice.
- `POST /payments`: one transaction; `SELECT … FOR UPDATE` on the invoice; `Idempotency-Key` with the `idempotency_keys` table (done → stored response, in progress → 409, different body → 422).
- `/students/[id]`: invoices and ledger in **shadcn-table** (client-side sorting), payment form (one `crypto.randomUUID()` key per open form, reused on retry; button disabled while sending; no optimistic update).
- Dashboard totals: API cache (`@nestjs/cache-manager`, 10 min, key deleted after the payment commits) + Next.js `'use cache'` with `cacheTag()` (`dashboard`, `student:<id>`), refreshed by the payment action.
- `system-design.md`: "record a payment" sequence diagram.

**Verification**
- [ ] Generating twice gives the same counts and one ledger row per invoice.
- [ ] A failed ledger insert leaves nothing behind.
- [ ] 10 parallel 500 BDT payments on a 1,000 BDT invoice → exactly 2 succeed, total paid 1,000.
- [ ] Same key twice → one payment, identical response; different body → 422; two simultaneous same-key requests → one payment.
- [ ] Second dashboard read comes from the cache; totals and the student page are fresh right after a payment.
- [ ] A payment works in the browser.

---

## C4. Background work: worker, import, scheduler (`not started`) · concepts 9, 10, 11, 12, 13, 14, 16, 17
**Goals**
- `worker.ts`; `imports` and `scheduled` queues; Redis settings per process (worker waits, API fails fast); default job options; clean shutdown; job logs.
- Cloudinary signed private upload (random `public_id`); API checks size ≤ 5 MB and the CSV header; upload rate limit.
- `POST /imports` → 202 (503 if Redis is down). Processor streams the CSV, 500 rows per batch, upserts by `student_code`, progress in PostgreSQL. Worker start re-adds unfinished work.
- `ScheduleModule` in the worker only; `dhakaToday()` / `dhakaMonthStart()`; crons `monthly-invoices`, `late-fees`, `reminders`; `job_runs` (one row per attempt).
- Late-fee statement; overdue stays overdue until paid; reminder insert-then-send in one transaction.
- `/jobs` page: polls every 2 s, progress bar, errors, scheduler run history in **shadcn-table**.
- `system-design.md`: "CSV import" and "nightly late fee" sequence diagrams.

**Verification**
- [ ] Fake CSV and oversized file rejected; good rows saved and bad rows listed.
- [ ] Running any job twice → effect once (import, invoices, late fees, reminders).
- [ ] Wiped queue + worker restart → import completes.
- [ ] `2026-12-09T19:30:00Z` → `2026-12-10`; correct date with the DB session in UTC.
- [ ] Partial payment on an overdue invoice keeps it overdue and no second fee is added.
- [ ] Reminder failing once → one row after the retry.
- [ ] Manual check: two workers → one run per `run_key`.
- [ ] Import progress is visible in the browser.

---

## C5. System design write-up (`not started`) · concept 18
**Goals**
- Complete `system-design.md`: failure table with a proof for each row, numbers, scaling path, what production would add, 5-minute script.
- Check every claim against the code and tests; list anything unproven.

**Verification**
- [ ] You can give the 5-minute walkthrough from the document alone.

---

## Plan change log
| Date | Change | Approved by |
|---|---|---|
| 2026-12-11 | Plan created from simplified prompt (`PROMPT.md`): 28 modules → 14, all concepts kept | User |
| 2026-12-11 | Tests use the `neondb_test` database on Neon (see D-013) | User |
| 2026-12-11 | No external tools: BullMQ + Redis replaced by pg-boss on PostgreSQL (see D-003, D-011) | User |
| 2026-12-11 | Reverted: BullMQ on hosted Redis Cloud (redis.io) instead of pg-boss (see D-003, D-011) | User |
| 2026-12-11 | `PROMPT.md` moved to `docs/spec.md`; `README.md` holds the project overview, updated at every commit | User |
| 2026-12-11 | Env files split per app: `backend/.env`, `frontend/.env.local` (see D-015) | User |
| 2026-12-11 | 14 modules → 5 commits (C1–C5), all concepts kept; M00 skeleton becomes part of C1 (see D-016) | User |
| 2026-12-11 | Tables use shadcn-table (see D-017); working practices from anindosarker/skills added to `spec.md` | User |
