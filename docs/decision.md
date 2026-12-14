# FeePay: decisions

Each entry: Context · Options · Decision · Scaling · Revisit when.
Status is **Accepted** (you approved) or **Proposed** (waiting for your yes).

---

## D-001: Stack (2026-12-11) · Accepted
**Context:** we need a typed full-stack setup that is common and well documented.
**Options:** (a) Next.js + NestJS + PostgreSQL + Drizzle; (b) Next.js only with route handlers; (c) Express + Prisma.
**Decision:** (a). NestJS gives modules, guards and DI that make auth and jobs easy to show. Drizzle keeps SQL visible, which matters for locks and `ON CONFLICT`.
**Scaling:** all parts run as several instances; limits are listed in D-004 and D-005.
**Revisit when:** never for this project.

## D-002: Three processes: web, api, worker (2026-12-11) · Accepted
**Context:** jobs and cron must not slow down or crash HTTP requests.
**Options:** (a) one process does everything; (b) api + separate worker; (c) one service per queue.
**Decision:** (b) plus the web app. The worker uses `NestFactory.createApplicationContext` (no HTTP).
**Scaling:** api and worker scale on their own.
**Complexity cost:** two Nest entry points and two terminals to run.
**Revisit when:** one queue needs very different resources from the others.

## D-003: BullMQ on hosted Redis Cloud; PostgreSQL is the source of truth (2026-12-11) · Accepted
**Context:** jobs need a queue. Nothing may be installed locally except Node.js (no Docker, no WSL). Money data must never depend on Redis.
**Options:** (a) BullMQ on Redis in WSL; (b) pg-boss (queue in PostgreSQL); (c) **BullMQ on Redis Cloud** (redis.io free plan, hosted like Neon).
**Decision:** (c), chosen by you. Redis holds only BullMQ queues, with `maxmemory-policy noeviction`. All state (import progress, run history) is in PostgreSQL, and the worker re-adds unfinished work on start-up (reconciliation).
**History:** briefly switched to pg-boss the same day, then reverted to BullMQ + Redis Cloud.
**Scaling:** many workers share one queue; each job goes to one worker.
**Complexity cost:** one more hosted service and URL; network delay on every Redis command (BullMQ is chatty), fine for learning. The free plan is small (about 30 MB) and may not offer disk persistence, so a lost queue is a real case, which reconciliation covers.
**Checked 2026-12-11:** Redis 8.8.0, connection and auth OK. `maxmemory-policy` was `volatile-lru` (must be changed to `noeviction` in the Redis Cloud console; `CONFIG SET` is blocked). AOF persistence is off (`aof_enabled:0`), so a restart can lose queued jobs; reconciliation covers this. The URL is `redis://` (not TLS), so traffic, including the password, is unencrypted.
**Revisit when:** job volume outgrows the free plan, or we need Redis HA.

## D-004: In-memory cache and rate limiting (2026-12-11) · Accepted
**Context:** we need caching and rate limiting without extra infrastructure.
**Options:** (a) in-memory stores; (b) shared stores (Redis or PostgreSQL); (c) none.
**Decision:** (a). Correct only with **one API instance**.
**Scaling:** with 2+ instances, each has its own cache (stale reads) and its own counters (limits multiply). Fix: a shared store (Redis is the usual choice).
**Revisit when:** we run a second API instance.

## D-005: `@nestjs/schedule` in the worker, and it only adds jobs (2026-12-11) · Accepted
**Context:** monthly invoices and daily late fees need a clock.
**Options:** (a) `@nestjs/schedule` in the worker that adds BullMQ jobs; (b) BullMQ Job Schedulers (`upsertJobScheduler`); (c) OS cron.
**Decision:** (a). The cron is an alarm clock; the queue gives retries, history and dedup.
**Scaling:** with 2 workers every cron fires twice. Deterministic jobIds (`late-fees-2026-12-10`) drop the second add while the first job is in Redis, and idempotent SQL makes a second run change nothing. Proper fixes are compared in D-022.
**Revisit when:** we run more than one worker in production.

## D-006: `numeric(12,2)` + `decimal.js` for money (2026-12-11) · Accepted
**Context:** JS floats drift (`0.1 + 0.2`), and node-postgres returns `numeric` as a string.
**Options:** (a) numeric + decimal.js; (b) integer paisa; (c) float.
**Decision:** (a), with CHECK constraints in the DB.
**Complexity cost:** every money value passes through `money.ts`.
**Revisit when:** never.

## D-007: Append-only ledger (2026-12-11) · Accepted
**Context:** we need a history of every money change that can be audited.
**Options:** (a) append-only `ledger_entries`; (b) only update invoice totals.
**Decision:** (a). Rows are never updated or deleted; corrections are new rows.
**Scaling:** grows forever; at 5,000 students it is small (numbers in `system-design.md`).
**Revisit when:** the table reaches tens of millions of rows (then partition by year).

## D-008: Access JWT + rotating refresh token in secure cookies (2026-12-11) · Accepted
**Context:** you asked for refresh tokens and secure cookies. The original prompt also said "single JWT, no refresh token", which contradicts this.
**Options:** (a) one long JWT in a cookie; (b) short access JWT + rotating refresh token stored hashed in DB; (c) server-side sessions.
**Decision:** (b). Access 15 min, refresh 7 days, both httpOnly + Secure + SameSite=Lax. Reuse of a revoked refresh token revokes the whole family. Browsers treat `localhost` as secure, so it works in local dev without HTTPS.
**Scaling:** access check needs no DB; refresh hits the DB once per 15 min per user.
**Complexity cost:** one table, a refresh endpoint, and web-side retry on 401.
**Revisit when:** we need "log out all devices" UI or SSO.

## D-009: Integration tests on real PostgreSQL and Redis (2026-12-11) · Accepted
**Context:** locks, constraints and job retries are the point; mocks would hide them.
**Options:** (a) real services; (b) mocks; (c) pg-mem.
**Decision:** (a). Tests use the `neondb_test` database and the same Redis Cloud database with a separate BullMQ key prefix (the free plan has only one logical database). Tables and test queues are reset before each test.
**Complexity cost:** slower tests (network); internet needed.
**Revisit when:** tests get too slow.

## D-010: One module = one commit; you commit (2026-12-11) · Accepted
**Context:** a learning project needs small, reviewable steps.
**Decision:** the assistant stops after each module with a commit handoff and waits for "committed".

## D-011: Nothing installed locally except Node.js; hosted services only (2026-12-11) · Accepted (replaces "Redis in WSL")
**Context:** you decided not to run Docker, WSL or any local service.
**Options:** (a) Redis in WSL; (b) Memurai on Windows; (c) hosted services: Neon, Redis Cloud, Cloudinary.
**Decision:** (c). Running the project needs only Node.js, internet, and the URLs/keys in `.env`.
**Complexity cost:** network delay; free-plan limits; no offline work.
**Revisit when:** latency or free-plan limits get in the way.

## D-012: Uploads straight to Cloudinary with a signed request (2026-12-11) · Accepted
**Context:** you asked for signed Cloudinary uploads. The original prompt also described Multer + local disk, which contradicts this.
**Options:** (a) browser → Cloudinary with a backend signature; (b) browser → API (Multer) → disk.
**Decision:** (a). The API signs a random `public_id`, `type: authenticated` (private), `resource_type: raw`. After upload, the API checks size ≤ 5 MB and the CSV header before creating the import.
**Scaling:** files never pass through the API; works with many API instances.
**Complexity cost:** the content check happens after upload, not during it; orphan files need cleanup later (out of scope, noted).
**Revisit when:** we need virus scanning or strict pre-upload checks.

## D-013: Hosted PostgreSQL on Neon (2026-12-11) · Accepted
**Context:** you provided a Neon database.
**Options:** (a) Neon; (b) local PostgreSQL 18 (installed).
**Decision:** (a) for the app. The given URL is the **direct** (non-pooler) endpoint, which suits migrations and `FOR UPDATE` transactions.
**Scaling:** Neon's pooler endpoint helps when connections grow.
**Complexity cost:** network latency from Bangladesh to Singapore (~50–80 ms per query); Neon may sleep when idle, so the first request is slower.
**Test database:** you chose Neon (2026-12-11). Tests use a separate database, `neondb_test`, on the same Neon project and branch, because tests truncate tables. A separate database needs no Neon API key and shares the same credentials.
**Revisit when:** tests feel slow because of network latency; then switch tests to local PostgreSQL 18 (already installed).

## D-014: Jest runs in ESM mode for the API (2026-12-11) · Accepted
**Context:** NestJS 12 packages are ESM only. Jest 30 under Node.js 22.15 cannot `require()` them from a CommonJS test file, and the scaffold's default unit test failed with "Must use import to load ES Module".
**Options:** (a) upgrade Node.js to 24.9+ and keep CommonJS tests; (b) run Jest in ESM mode (`extensionsToTreatAsEsm`, `ts-jest` with `useESM`, `--experimental-vm-modules`); (c) switch the API to Vitest, which NestJS 12 uses by default for ESM projects.
**Decision:** (b). It keeps Jest, as the plan requires, and needs no change to the developer's Node.js installation. `tsconfig.spec.json` compiles tests as ESM while the app itself stays CommonJS, which NestJS supports.
**Complexity cost:** every Jest run prints an ExperimentalWarning, and the test config is slightly more involved.
**Revisit when:** Node.js is upgraded to 24.9+ (then plain CommonJS Jest works) or we decide to move the API to ESM/Vitest.

## D-015: One env file per app (2026-12-11) · Accepted
**Context:** a single `.env` at the repo root was meant to serve api, worker and web. Next.js only loads env files from its own folder (`frontend/`), and the frontend must never be able to read backend secrets.
**Options:** (a) one root `.env`, backend loads `../.env`, frontend gets a copy of its values; (b) **one file per app**: `backend/.env` and `frontend/.env.local`, each with its own `.env.example`.
**Decision:** (b), chosen by you. `backend/.env` holds every secret and serves both the API and the worker (same folder). `frontend/.env.local` holds only `NEXT_PUBLIC_API_URL`. Only `NEXT_PUBLIC_*` values are sent to the browser.
**Scaling:** matches how each app is deployed on its own; each deployment gets its own env settings.
**Complexity cost:** two example files to keep current; a value both apps need (the API URL / web origin) is written in both.
**Revisit when:** we add a shared package that needs config from both apps.

## D-016: 5 commits instead of 14 modules (2026-12-11) · Accepted
**Context:** you asked for only 4–5 commits.
**Options:** (a) keep 14 small modules; (b) **5 commits grouped by area**: foundation, access, money, background work, write-up; (c) 4 commits (write-up folded into C4).
**Decision:** (b), chosen by you. All 18 concepts are kept. The M00 skeleton becomes the first part of C1 and is committed with it.
**Complexity cost:** each commit is larger and harder to review; a mistake found late means a bigger diff. Inside each commit we still work problem by problem (Explain → Build → Test → Document).
**Revisit when:** a commit gets too big to review; then split it.

## D-017: shadcn-table for the 3 lists (2026-12-11) · Accepted
**Context:** you asked to use [anindosarker/shadcn-table](https://github.com/anindosarker/shadcn-table) where it fits, at a basic level. It is a TanStack Table v9 data table, copied into the project with the shadcn CLI (`components/ui/shadcn-table/`).
**Options:** (a) shadcn-table for the students, invoices/ledger and job-run lists; (b) plain HTML tables with Tailwind; (c) TanStack Table directly.
**Decision:** (a). Students: server-side pagination and search, so the database does the work (concept 4). Invoices, ledger, job runs: client-side sorting only. No other features.
**Base:** **Base UI** (the README's quick start), approved by you. The install needs `shadcn init` in `frontend/`, which adds `components.json` and some shadcn/ui parts.
**Complexity cost:** many copied files and a few new packages (TanStack Table, lucide-react and others) for 3 tables; the table becomes a client component, so data is fetched on the server and passed in.
**Revisit when:** the copied code gets in the way of learning; then fall back to (b).

## D-018: Next.js `cacheComponents` mode on (2026-12-11) · Accepted
**Context:** the frontend skeleton turned on `cacheComponents: true` in `next.config.ts` (Next.js 16.5). It changes how pages are cached.
**Options:** (a) **keep it on**: cache with `'use cache'`, tag with `cacheTag()`, refresh with `revalidateTag()` / `updateTag()`; (b) turn it off and use the older `fetch(url, { next: { tags } })` style.
**Decision:** (a), approved by you. It is the current model in the installed version. Exact function names are checked against the installed Next.js docs in C3.
**Scaling:** the Next.js cache lives in one server process by default; several frontend instances would need a shared cache handler.
**Complexity cost:** a newer model with fewer tutorials; uncached data must sit inside `<Suspense>`.
**Revisit when:** it blocks a page in C2–C4.

## D-019: C1 foundation choices (2026-12-11) · Accepted
**Context:** C1 needed answers on config, password hashing, seed data, column types and migrations. You chose the recommended answers.
**Decisions:**
- **Config:** `@nestjs/config` + `class-validator`. The backend refuses to start if a required value is missing or invalid.
- **Password hashing:** Node's built-in `crypto.scrypt` (random 16-byte salt, 64-byte key, compared with `timingSafeEqual`). No new package. `bcryptjs` and `argon2` were the alternatives.
- **Seed passwords:** read from `SEED_ADMIN_PASSWORD` / `SEED_STAFF_PASSWORD` in `backend/.env`, never written in code.
- **Status columns:** PostgreSQL enums (Drizzle `pgEnum`). The database rejects any other value. Adding a value later needs a migration.
- **Batch:** a plain text column on `users` and `students`; no batches table.
- **Seed fee plans:** "Monthly Standard" 2,000 BDT (due 10th, late fee 200) and "Monthly Premium" 3,500 BDT (due 10th, late fee 300).
- **Migrations:** `drizzle-kit generate` writes SQL files that are committed and read; `drizzle-kit migrate` applies them. No `drizzle-kit push`.
**Scaling:** none of these limit scaling. scrypt is deliberately slow (CPU) per login, which the login rate limit (C2) keeps in check.
**Revisit when:** we need a new enum value often (then switch that column to text + CHECK).

## D-020: Own small rate-limit guard instead of `@nestjs/throttler` (2026-12-11) · Accepted
**Context:** `@nestjs/throttler` 6.8 (the latest) is published only as CommonJS and `require()`s `@nestjs/common`, which is ESM only in NestJS 12. Node 22.15 runs that fine, but Jest (D-014) cannot load it, so no test file that boots the app could run.
**Options:** (a) upgrade Node.js to 24.9+ so Jest can `require()` ESM; (b) **write a ~40-line guard**: fixed window per (route, client IP), in memory, `429` + `Retry-After`; (c) skip the rate-limit test.
**Decision:** (b), made while you were away so the work could continue; approved by you on 2026-12-11. `src/common/rate-limit.guard.ts`, used with `@UseGuards(RateLimitGuard)` + `@RateLimit({ limit, windowMs })`. Login: 5 per 15 min. Upload sign: 20 per 10 min. Start import: 10 per 10 min. `@nestjs/throttler` was uninstalled.
**Scaling:** same as D-004: counters live in one process; two API instances double the limit. Production: the same counter in Redis (`INCR` + `EXPIRE`).
**Complexity cost:** our own code to maintain; fixed windows allow a burst at a window edge (up to 2× the limit in a short time). Good enough for login.
**Revisit when:** Node.js is upgraded (then (a) is possible), or a second API instance runs.

## D-021: Browser talks only to Next.js; `/api/*` is proxied; session renewal route (2026-12-11) · Accepted
**Context:** cookies must be first-party and httpOnly, server components must call the API with the user's token, and `'use cache'` functions cannot read `cookies()`.
**Decisions:**
- `next.config.ts` rewrites `/api/:path*` to the NestJS API (`API_URL`). The browser sees one origin, so no CORS and the API's `Set-Cookie` lands on the web origin. All API routes moved under the `/api` prefix (`configureApp()` in `app.setup.ts`, shared by `main.ts` and the tests). `API_URL` replaces `NEXT_PUBLIC_API_URL` in `frontend/.env.local`: the browser never needs the API address, so nothing is exposed (updates D-015).
- The refresh cookie's path is `/api/auth` (the spec said `/auth/refresh`) so that refresh, logout and the renew route all receive it, and no other route does.
- `GET /api/auth/renew?next=…` is a Next.js route handler (file routes win over rewrites). Pages that find no access cookie or get a 401 send the browser there; it rotates the refresh token and returns to the page, or goes to `/login`. `next` must start with `/` and not `//` (no open redirect).
- `'use cache'` functions take the access token as an **argument**, so it is part of the cache key: each user (and each 15-minute token) has its own entries, and one batch's data can never be served to another batch's staff. 4xx answers are returned as values (safe to cache for that token); 5xx and network errors throw (never cached).
**Scaling:** the Next.js cache is in one process (D-018).
**Complexity cost:** one extra hop (web → api) for browser calls; cache entries are per user, so the hit rate is lower than a shared cache would give.
**Revisit when:** the API is deployed on its own domain, or many users share the same view.

## D-022: Cron in two workers: the fixes compared (2026-12-11) · Accepted (spec)
**Context:** `@nestjs/schedule` runs in every worker process, so with N workers every cron fires N times.
**What we do now:** deterministic jobIds (`late-fees-2026-12-11`) make BullMQ ignore a second add while the first job is still in Redis (completed jobs are kept 7 days), and every processor's SQL is idempotent, so even a second run changes nothing. Checked by hand on 2026-12-11: two workers running together, one `job_runs` row per `run_key`.
**Proper fixes:**
| Fix | How | Cost |
|---|---|---|
| BullMQ Job Schedulers | `queue.upsertJobScheduler('late-fees', { pattern, tz })`: Redis holds the schedule and makes one job per tick, however many workers run | Schedule lives in Redis: a wiped Redis loses it until the next start re-upserts it |
| A lock | Cron handler takes a Redis/PostgreSQL lock (`pg_try_advisory_lock`) before adding the job | Lock expiry and crash handling to get right |
| One scheduler process | Run cron in a separate single-instance process; workers only process | One more process to deploy and watch |
**Revisit when:** we run more than one worker in production; Job Schedulers is the first choice.

## D-023: Cloudinary keeps the `.csv` extension on raw uploads (2026-12-11) · Accepted (bug fix)
**Context:** found in the browser test: for raw files Cloudinary appends the uploaded file's extension to the signed `public_id` (`feepay-imports/<uuid>.csv`), so `POST /api/imports` rejected it.
**Decision:** the browser always uploads the file as `upload.csv`, and the API accepts the signed id with an optional `.csv` suffix (still only our folder and a UUID). The import tests now use `.csv` ids.

## D-024: Payments from a screenshot are approved automatically

- **Status:** Superseded by D-026 (2026-12-11)
- **Decision:** Staff upload a bKash, Nagad or bank screenshot. Local OCR (tesseract.js, no outside API key) reads the TrxID, amount and method, and the payment is recorded at once, with no manual approval.
- **Guards:** `payments.trx_id` is UNIQUE, so one transaction pays only once, whoever uploads it. The amount still cannot exceed the invoice balance, and the usual row lock and ledger apply.
- **Known risk:** A fake or edited screenshot is accepted. Only checking the TrxID against the bKash/Nagad merchant API would close that.

## D-025: Admin audit log, written as plain sentences (2026-12-11) · Accepted (owner's request)
**Context:** the admin wants one place that shows who did what, including what failed, readable without knowing the code.
**Decision:** a new `audit_log` table holds one plain sentence per action, e.g. "New invoice "Mid-term exam" of 500.00 BDT created for A-1 (Rafi Ahmed) by staff.a". The admin reads it on `/audit` (`GET /api/audit`, admin only, search and a done/failed filter).
- **What is logged as done:** sign in/out, students added/edited/deactivated, invoices (one-off and monthly), payments, imports started/finished/failed, and background jobs that changed something (invoices, late fees, reminders).
- **What is logged as failed:** every failed API request, from the global `ErrorFilter`, written as "<who> tried to <action>, but it failed: <reason>". The reason is the same plain message the user saw. Failed sign-ins are logged with the email that was typed. Reused refresh tokens are logged too.
- **Not logged:** 401 on normal pages (an expired session is routine; the web app renews it) and repeat job runs that changed nothing.
- **Consistency:** the payment's audit row is written inside the payment transaction, so they commit together. Every other audit row is written after the action succeeds and is best effort: if that insert fails, it is logged on the server and the user's action still stands.
- **No foreign key** on `actor_id`, and the actor's short name is copied into the row, so the history survives a deleted user.
- **Trade-off:** search is `ILIKE '%text%'` without an index. That is fine for this size; a large log would need a trigram index or a time range filter.

## D-026: A screenshot only fills in the payment form; staff submit it (2026-12-11) · Accepted (owner's request, replaces D-024)
**Decision:** `POST /api/payments/read-proof` runs the OCR and returns `{ amount, method, trxId }`. It records nothing. The payment form fills itself in, and staff check the values and press "Record payment", which goes through the normal `POST /api/payments` with its Idempotency-Key. `trxId` is now an optional field there (ignored for cash).
- **Guards kept:** `payments.trx_id` stays UNIQUE (a used TrxID gets 409, already at read time), and the balance check, row lock and ledger are unchanged.
- **Why:** a person now looks at every screenshot payment before it counts, which closes most of D-024's "fake screenshot" risk.

## D-027: Dashboard and staff performance are admin only (2026-12-11) · Accepted (owner's request)
**Decision:** `GET /api/dashboard*` is `@Roles('admin')`; staff land on `/students` and no longer see the Dashboard menu item. A new admin page `/staff` (`GET /api/staff/performance`) rates each staff user on two numbers:
- **Collection rate:** paid ÷ billed for this Dhaka month's invoices in their batch. Good ≥ 80%, average 50–79%, below that "needs follow-up".
- **What they recorded:** count and sum of payments with `recorded_by` = that user, this month and all time. Plus their batch's outstanding amount and overdue invoices.
- **Trade-off:** staff sharing a batch share the batch numbers; only "what they recorded" is personal. Computed fresh on each request (one query, a handful of staff rows), not cached.
- **Students:** admins can switch a student between active and inactive (`POST /api/students/:id/activate` / `deactivate`, both audited). Inactive students keep their history and open invoices but get no new monthly tuition.

## D-028: Only staff record payments (2026-12-11) · Accepted (owner's request)
**Decision:** `POST /api/payments` and `POST /api/payments/read-proof` are `@Roles('staff')`. An admin gets 403 and the student page shows a note instead of the payment form. Staff take the money; the admin oversees it through the ledger, the dashboard, staff performance and the audit log. This also keeps "payments recorded" on the staff performance page a fair count of each staff member's work.

## D-029: Staff own the daily work; admin oversees (2026-12-11) · Accepted (owner's request)
- **Invoices:** `POST /api/invoices` (one-off fees) is `@Roles('staff')`, like payments (D-028). The admin keeps the monthly tuition run, student status, the dashboard, staff performance and the audit log.
- **Names:** people show as "Staff A" / "Admin" (`personName()`: the email's local part, split on `.`/`_`/`-`, capitalised), in audit sentences and on every page. Stored emails are unchanged.
- **Staff home `/collect` ("My collections"):** collected today and this month (their own payments), their batch's collection rate with their rank among staff, and a "Who still owes" list (overdue first) with Call, Remind and Collect buttons. `GET /api/staff/me`.
- **Manual reminder:** `POST /api/staff/reminders/:studentId` sends the guardian one (fake) SMS for everything overdue. It writes `reminders_log` rows, the same UNIQUE (invoice, day) table as the nightly job, so a guardian gets at most one reminder per invoice per day from either path. Audited.
- **UI feedback:** in-app toasts (sonner) and dialogs; no browser `alert`/`confirm`.

## D-030: OCR reads phone screenshots after upscaling (2026-12-11)
**Problem:** a real bKash screenshot (376 px wide) read nothing: Tesseract misread small text ("CLQ2HMI3MU" → "CLQ2HMIBMU", "৳310.00" → "31000"), and the parser expected each value right after its label, but bKash puts labels and values in two columns.
**Decision:** `sharp` scales the image to ~1200 px wide, grayscale, normalized, lightly sharpened, before OCR. The parser reads two-column layouts (value on the row under its label), needs a TrxID to have both letters and digits (so a phone number never matches), and for "Total ৳310.00 / ৳300.00 + ৳10.00" takes **300.00**, the amount sent (the 10.00 is the bKash charge, which the institute doesn't receive). If ৳ was read as a digit ("5300.00"), the total decides which reading adds up. Staff still check every value before submitting (D-026).

## D-031: One TrxID pays one due; extra money is refunded (2026-12-13) · Accepted (owner's request)
**Problem:** the same bKash/Nagad transaction ID could be entered for several students, so one screenshot paid many dues.
**Decision:** `payments.trx_id` is UNIQUE across all students. A second use gets a 409 that names the student and date it already paid. If a TrxID screenshot shows more than the due, the due is settled in full, `extra_amount` stores the rest, and staff see "Refund extra X BDT to the guardian (Staff A)". Cash can't overpay: it is refused.

## D-032: One pattern for every long task: a `jobs` row plus a queue (2026-12-13)
**Decision:** a button or cron creates a `jobs` row (with `job_items` per person/row) and returns its id at once. A BullMQ worker does the work and updates progress ("12 of 40 payslips"). The browser follows it through SSE (`GET /api/jobs/events`, Redis pub/sub), with 2 s polling as the fallback. When a job ends a notification goes to the bell. "Retry failed items" resets only the failed items, through a per-type retry handler. One trigger button stays disabled while a job of its type is running.

## D-033: Redis for cache, locks, rate limits and idempotency (2026-12-13)
**Decision:** all queues share one Redis connection per process (the Redis Cloud free plan has a connection limit). Under the `app:` key prefix:
- Dashboard and report summaries are cached for 5 minutes, keyed by month (`dashboard:all:2026-12`, `report:summary:2026-12`), and cleared after any payment, refund, expense or payroll change.
- Cron runs take a 10-minute lock (`cron:<jobId>`), so two API instances add a job only once.
- Fixed-window rate limits apply to login, payments and SMS/email sending.
- Idempotency keys (24 h) protect payments, refunds, payroll runs and payslip sending. The `idempotency_keys` table is dropped; a payment also falls back to its UNIQUE `idempotency_key` column.

## D-034: Cursor pagination for the new lists (2026-12-13)
**Decision:** expenses, reminders and jobs use keyset pagination: the cursor is base64url of the last row's (sort value, id). It stays fast and never shows duplicates when rows are added in between. The old student list keeps page numbers.

## D-035: Expenses with receipts; soft delete only (2026-12-13)
**Decision:** staff submit expenses (pending). The admin approves, rejects (with a reason) or marks them paid. Each expense takes up to 5 receipts (PDF/PNG/JPG/WEBP, 5 MB each, checked by magic bytes), stored in Cloudinary and never in the database. Recurring bills (rent, internet…) are added on the 1st, already approved, once per bill per month (UNIQUE bill + period). Financial rows are never deleted, only marked deleted, and they can be restored. Every status change is audited with before/after.

## D-036: Finance reports: cached summary, files built in the background (2026-12-13)
**Decision:** income = payments (not voided) − refunds. Costs = paid bills + net salaries of sent payroll runs. Profit = income − costs. The summary (6-month trend, batch revenue, bills by category, defaulters) is cached for 5 minutes. Full reports (income vs expense, batch revenue, defaulters) are built as CSV or PDF by a job on the `work` queue, stored in Cloudinary (`feepay-reports`, deleted after 7 days) and downloaded from the job.

## D-037: Fee reminders: a logged outbox, sent once (2026-12-13) · Accepted (owner's request)
**Decision:** every day at 08:00 the planner queues reminders 3 days before the due date, on the due date, and 7 days after. Windows let a missed day catch up. Each reminder is a `fee_reminders` row with a UNIQUE dedupe key (invoice + kind), so it is never sent twice. Each is a queue job with 3 attempts and exponential backoff, at most 30 a minute, plus a monthly quota (REMINDER_MONTHLY_LIMIT, default 300; over it the job waits for next month). SMS is faked (logged) for now.

## D-038: Payroll: one run per month, payslip PDFs, emails through Brevo (2026-12-13) · Accepted (owner's request)
**Decision:**
- The admin manages employees: fixed monthly, per class or per hour. Salary changes are audited with before/after.
- Each month has one `payroll_runs` row (UNIQUE period). The 1st-of-month cron opens it as a draft with a sheet row per active employee. The admin enters classes, hours, bonus, advance and deduction.
- "Run payroll" returns a job at once. The worker calculates each payslip with Decimal math: base = rate × units, gross = base + bonus, net = gross − advance − deduction, never below 0. It upserts the payslip (UNIQUE run + employee) and renders its PDF. A second run updates the payslips and never duplicates them.
- "Send payslips" (after a confirm, optionally scheduled for later) queues one email job per payslip: Brevo API, 3 tries, EMAIL_PER_MINUTE limit. A payslip already emailed is skipped. The month is then locked.
- The Brevo key lives only in env (BREVO_API_KEY, MAIL_FROM_EMAIL). Without it, sends fail clearly with no retries.

## D-039: Payment corrections: refunds and voids, never edits (2026-12-13)
**Decision:** only the admin corrects payments. A refund (part or all of a payment) adds a `refunds` row and a `refund` ledger row (+, owed again), and lowers the invoice's paid amount. A void marks a wrong payment voided (kept, not deleted), reverses it with a `void` ledger row and frees its TrxID so staff can enter the right payment. A partly refunded payment can't be voided. Both run in one transaction with the payment and invoice rows locked, and are audited with before/after. Refunds need an Idempotency-Key.
