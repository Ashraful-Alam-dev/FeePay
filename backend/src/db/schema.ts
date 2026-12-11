import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// Money is numeric(12,2) in BDT. node-postgres returns it as a string;
// convert it with money.ts, never with Number().
const money = (name: string) => numeric(name, { precision: 12, scale: 2 });

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum('user_role', ['admin', 'staff']);
export const studentStatus = pgEnum('student_status', ['active', 'inactive']);
export const invoiceStatus = pgEnum('invoice_status', [
  'unpaid',
  'partial',
  'paid',
  'overdue',
]);
export const paymentMethod = pgEnum('payment_method', [
  'cash',
  'bkash',
  'nagad',
  'bank',
]);
// Monthly tuition comes from the fee plan; the others are one-off invoices added by staff.
export const feeType = pgEnum('fee_type', [
  'tuition',
  'admission',
  'exam',
  'transport',
  'other',
]);
export const ledgerType = pgEnum('ledger_type', [
  'invoice',
  'payment',
  'late_fee',
]);
export const idempotencyStatus = pgEnum('idempotency_status', [
  'in_progress',
  'done',
]);
export const importStatus = pgEnum('import_status', [
  'queued',
  'processing',
  'done',
  'failed',
]);
export const jobRunStatus = pgEnum('job_run_status', [
  'running',
  'done',
  'failed',
]);

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: userRole('role').notNull(),
    batch: text('batch'),
    createdAt: createdAt(),
  },
  (t) => [
    // Admin sees every batch; staff is tied to exactly one batch.
    check(
      'users_batch_matches_role',
      sql`(${t.role} = 'admin' AND ${t.batch} IS NULL) OR (${t.role} = 'staff' AND ${t.batch} IS NOT NULL)`,
    ),
  ],
);

export const refreshTokens = pgTable('refresh_tokens', {
  id: id(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  familyId: uuid('family_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const feePlans = pgTable(
  'fee_plans',
  {
    id: id(),
    name: text('name').notNull().unique(),
    amount: money('amount').notNull(),
    dueDay: integer('due_day').notNull(),
    lateFee: money('late_fee').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('fee_plans_amount_positive', sql`${t.amount} > 0`),
    check('fee_plans_late_fee_not_negative', sql`${t.lateFee} >= 0`),
    check('fee_plans_due_day_range', sql`${t.dueDay} BETWEEN 1 AND 28`),
  ],
);

export const students = pgTable(
  'students',
  {
    id: id(),
    studentCode: text('student_code').notNull().unique(),
    name: text('name').notNull(),
    batch: text('batch').notNull(),
    guardianPhone: text('guardian_phone').notNull(),
    feePlanId: uuid('fee_plan_id')
      .notNull()
      .references(() => feePlans.id),
    status: studentStatus('status').notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [
    // Only the indexes the /students list query needs (EXPLAIN output is in learning.md).
    // text_pattern_ops lets a btree index answer  lower(col) LIKE 'abc%'  in any collation.
    index('students_name_search_idx').on(
      sql`lower(${t.name}) text_pattern_ops`,
    ),
    index('students_code_search_idx').on(
      sql`lower(${t.studentCode}) text_pattern_ops`,
    ),
    // Staff list without a search: WHERE batch = $1 ORDER BY name, id LIMIT 20.
    index('students_batch_name_idx').on(t.batch, t.name, t.id),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    period: date('period').notNull(), // first day of the month, e.g. 2026-12-01
    feeType: feeType('fee_type').notNull().default('tuition'),
    title: text('title'), // e.g. "Mid-term exam"; null for tuition
    amountDue: money('amount_due').notNull(),
    lateFee: money('late_fee').notNull().default('0'),
    amountPaid: money('amount_paid').notNull().default('0'),
    status: invoiceStatus('status').notNull().default('unpaid'),
    dueDate: date('due_date').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Last line of defence against generating the same month twice.
    // Only tuition is one-per-month; a student can have many one-off fees in a month.
    uniqueIndex('invoices_student_period_tuition_unique')
      .on(t.studentId, t.period)
      .where(sql`${t.feeType} = 'tuition'`),
    check(
      'invoices_period_is_first_day',
      sql`EXTRACT(DAY FROM ${t.period}) = 1`,
    ),
    check('invoices_amount_due_positive', sql`${t.amountDue} > 0`),
    check('invoices_late_fee_not_negative', sql`${t.lateFee} >= 0`),
    check('invoices_amount_paid_not_negative', sql`${t.amountPaid} >= 0`),
    // Never overpaid, even if application code has a bug.
    check(
      'invoices_not_overpaid',
      sql`${t.amountPaid} <= ${t.amountDue} + ${t.lateFee}`,
    ),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    amount: money('amount').notNull(),
    method: paymentMethod('method').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    // Transaction ID read from an uploaded bKash/Nagad/bank screenshot.
    // UNIQUE: one real transaction can pay only once, whoever uploads it.
    trxId: text('trx_id').unique(),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [check('payments_amount_positive', sql`${t.amount} > 0`)],
);

// Append-only: rows are never updated or deleted (D-007).
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: id(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    paymentId: uuid('payment_id').references(() => payments.id),
    type: ledgerType('type').notNull(),
    amount: money('amount').notNull(), // signed: + adds to what is owed, - reduces it
    balanceAfter: money('balance_after').notNull(), // the invoice's remaining balance
    createdAt: createdAt(),
  },
  // The student page reads a student's ledger (no other index covers student_id).
  (t) => [index('ledger_entries_student_idx').on(t.studentId, t.createdAt)],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    response: jsonb('response'), // { statusCode, body } once done
    status: idempotencyStatus('status').notNull().default('in_progress'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export const importJobs = pgTable('import_jobs', {
  id: id(),
  fileId: text('file_id').notNull(), // Cloudinary public_id
  status: importStatus('status').notNull().default('queued'),
  totalRows: integer('total_rows'),
  processedRows: integer('processed_rows').notNull().default(0),
  failedRows: integer('failed_rows').notNull().default(0),
  errors: jsonb('errors').notNull().default([]), // first 100 bad rows
  error: text('error'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const remindersLog = pgTable(
  'reminders_log',
  {
    id: id(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    sentOn: date('sent_on').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('reminders_log_invoice_day_unique').on(t.invoiceId, t.sentOn)],
);

export const jobRuns = pgTable('job_runs', {
  id: id(),
  name: text('name').notNull(),
  runKey: text('run_key').notNull(), // the BullMQ jobId, e.g. late-fees-2026-12-10
  attempt: integer('attempt').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  rowsAffected: integer('rows_affected'),
  status: jobRunStatus('status').notNull().default('running'),
  error: text('error'),
  createdAt: createdAt(),
});

export const auditOutcome = pgEnum('audit_outcome', ['success', 'failed']);

// One plain sentence per action, for the admin's audit page.
// No foreign key on actor_id: the history should outlive the user row.
export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    actorId: uuid('actor_id'), // null when the system did it (cron, worker)
    actor: text('actor').notNull(), // "Admin", "Staff A" or "System"
    action: text('action').notNull(), // e.g. payment.recorded
    outcome: auditOutcome('outcome').notNull(),
    message: text('message').notNull(),
    targetId: text('target_id'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_log_created_idx').on(t.createdAt)],
);
