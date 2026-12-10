# FeeFlow Lite: system design

Short enough to read in 10 minutes. Sections are filled as modules finish.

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

## 3. Flows
_TODO C3: record a payment (sequence diagram)._
_TODO C4: CSV import (sequence diagram)._
_TODO C4: nightly late fee (sequence diagram)._

## 4. Failure table
| What fails | What happens | Why no money is lost | Proof |
|---|---|---|---|
| Redis is wiped | _TODO_ | | |
| Worker crashes mid-import | _TODO_ | | |
| Payment double-clicked | _TODO_ | | |
| Two payments at once | _TODO_ | | |
| Cron fires in two workers | _TODO_ | | |
| A job fails 3 times | _TODO_ | | |
| API restarts (cache, rate limits lost) | _TODO_ | | |
| PostgreSQL is down | Everything returns errors. It is the single point of failure. | Nothing is written, so nothing is half-written. | _TODO_ |

## 5. Guarantees
_TODO: where each transaction starts and ends; which operations happen exactly once in effect, and how._

## 6. Numbers (5,000 students)
_TODO C5: invoices/month, ledger rows/year, payments/day, CSV size; justify batch size 500, indexes, no partitioning._

## 7. Scaling path
| Change | What breaks | Fix we would make | Cost |
|---|---|---|---|
| 2+ API instances | _TODO_ | | |
| 2+ workers | _TODO_ | | |
| 10× data | _TODO_ | | |
| Too many DB connections | _TODO_ | | |
| Read-heavy dashboard | _TODO_ | | |

## 8. What production would add
_TODO C5: one line each: monitoring/alerts on failed jobs, backups, payment gateway webhooks, real SMS with idempotency keys, orphan upload cleanup._

## 9. Explain it in 5 minutes
_TODO C5._
