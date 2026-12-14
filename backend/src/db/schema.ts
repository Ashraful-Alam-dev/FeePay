import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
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
  'refund', // money given back: the balance goes up again
  'void', // a payment entered by mistake, reversed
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
    // The screenshot showed more than the due: the due is paid in full and this part
    // is handed back to the guardian by the staff member (D-031).
    extraAmount: money('extra_amount').notNull().default('0'),
    // A payment entered wrongly is voided (never deleted) and entered again (D-039).
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by'),
    voidReason: text('void_reason'),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('payments_amount_positive', sql`${t.amount} > 0`),
    check('payments_extra_not_negative', sql`${t.extraAmount} >= 0`),
  ],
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

// Idempotency keys moved to Redis with a 24 h TTL (D-033); the table is gone.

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
    entity: text('entity'), // e.g. expense, payment, employee, payroll_run
    before: jsonb('before'), // the changed fields before and after, for edits
    after: jsonb('after'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_log_created_idx').on(t.createdAt)],
);

// ---------- Background jobs (one pattern for every long task, D-032) ----------

export const jobStatus = pgEnum('job_status', [
  'queued',
  'running',
  'done',
  'failed',
]);
export const jobItemStatus = pgEnum('job_item_status', [
  'pending',
  'done',
  'failed',
]);

// One row per thing a user (or the scheduler) started: a payroll run, a report, a
// batch of emails. The UI shows it as a progress card and in the notification bell.
export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    type: text('type').notNull(), // e.g. payroll.calculate, report.generate
    title: text('title').notNull(), // "Payroll for December 2026"
    status: jobStatus('status').notNull().default('queued'),
    progress: integer('progress').notNull().default(0), // 0-100
    total: integer('total').notNull().default(0),
    processed: integer('processed').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    unit: text('unit').notNull().default('items'), // "12 of 40 payslips"
    params: jsonb('params').notNull().default({}),
    result: jsonb('result'), // small summary, e.g. totals
    resultFile: text('result_file'), // stored file id (download)
    resultName: text('result_name'), // file name offered to the browser
    link: text('link'), // page to open when done, e.g. /payroll/2026-12
    error: text('error'),
    createdBy: uuid('created_by').references(() => users.id), // null = scheduler
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('jobs_created_idx').on(t.createdAt, t.id),
    index('jobs_type_status_idx').on(t.type, t.status),
  ],
);

// The pieces of a job (each payslip, each email), so a failure shows on its own row
// and "Retry failed items" re-runs only those.
export const jobItems = pgTable(
  'job_items',
  {
    id: id(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    ref: text('ref').notNull(), // what it is about, e.g. a payslip id
    label: text('label').notNull(), // "Rafi Ahmed"
    status: jobItemStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique('job_items_job_ref_unique').on(t.jobId, t.ref)],
);

// In-app notifications for the bell (bills due soon, a report is ready...).
// user_id null = every admin.
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id),
    kind: text('kind').notNull(), // bill.due_soon, job.done, job.failed
    title: text('title').notNull(),
    body: text('body'),
    link: text('link'),
    dedupeKey: text('dedupe_key').unique(), // e.g. bill-due-<expense>-<day>
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.createdAt)],
);

// ---------- Expenses and utility bills (step 1, D-035) ----------

export const expenseCategory = pgEnum('expense_category', [
  'rent',
  'electricity',
  'water',
  'gas',
  'internet',
  'phone',
  'supplies',
  'maintenance',
  'marketing',
  'transport',
  'other',
]);
export const expenseStatus = pgEnum('expense_status', [
  'pending', // submitted, waiting for an admin
  'approved',
  'rejected',
  'paid',
]);

// A bill that repeats every month (rent, internet). On the 1st the scheduler creates
// that month's expense from it; UNIQUE(recurring_bill_id, period) on expenses makes a
// second run a no-op.
export const recurringBills = pgTable(
  'recurring_bills',
  {
    id: id(),
    category: expenseCategory('category').notNull(),
    vendor: text('vendor').notNull(),
    amount: money('amount').notNull(),
    dueDay: integer('due_day').notNull(), // day of the month the bill is due (1-28)
    note: text('note'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('recurring_bills_amount_positive', sql`${t.amount} > 0`),
    check('recurring_bills_due_day', sql`${t.dueDay} BETWEEN 1 AND 28`),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    id: id(),
    category: expenseCategory('category').notNull(),
    vendor: text('vendor').notNull(),
    amount: money('amount').notNull(),
    dueDate: date('due_date').notNull(),
    status: expenseStatus('status').notNull().default('pending'),
    note: text('note'),
    submittedBy: uuid('submitted_by').references(() => users.id), // null = scheduler
    approvedBy: uuid('approved_by').references(() => users.id), // who approved or rejected
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectReason: text('reject_reason'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidBy: uuid('paid_by').references(() => users.id),
    paidMethod: paymentMethod('paid_method'),
    recurringBillId: uuid('recurring_bill_id').references(
      () => recurringBills.id,
    ),
    period: date('period'), // month of a recurring bill, e.g. 2026-12-01
    // Soft delete only: financial records are never removed (D-035).
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check('expenses_amount_positive', sql`${t.amount} > 0`),
    unique('expenses_recurring_period_unique').on(t.recurringBillId, t.period),
    index('expenses_created_idx').on(t.createdAt, t.id),
    index('expenses_due_idx').on(t.dueDate, t.status),
  ],
);

// Receipts and bills (images or PDF), stored in Cloudinary; only the id is here.
export const expenseFiles = pgTable(
  'expense_files',
  {
    id: id(),
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id),
    fileId: text('file_id').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('expense_files_expense_idx').on(t.expenseId)],
);

// ---------- Fee reminders (step 2, D-037) ----------

export const reminderKind = pgEnum('reminder_kind', [
  'before_3', // 3 days before the due date
  'due_day', // on the due date
  'after_7', // 7 days after the due date
  'manual', // a staff member pressed "Remind"
]);
export const reminderStatus = pgEnum('reminder_status', [
  'queued',
  'sent',
  'failed', // all 3 attempts failed
  'skipped', // paid before it went out
]);

// Every reminder, one row each. dedupe_key is UNIQUE, so a reminder is never queued
// twice: "<invoice>:<kind>" for the automatic ones, "manual:<student>:<day>" for a
// staff member's. The row is the outbox: the queue only carries its id.
export const feeReminders = pgTable(
  'fee_reminders',
  {
    id: id(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    kind: reminderKind('kind').notNull(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    invoiceId: uuid('invoice_id').references(() => invoices.id), // null for a manual one (all overdue)
    channel: text('channel').notNull().default('sms'),
    to: text('to').notNull(), // guardian phone
    amount: money('amount').notNull(), // balance when it was queued
    dueDate: date('due_date'),
    message: text('message').notNull(),
    status: reminderStatus('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    jobId: uuid('job_id').references(() => jobs.id), // the daily run it belongs to
    requestedBy: uuid('requested_by').references(() => users.id), // manual only
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('fee_reminders_created_idx').on(t.createdAt, t.id),
    index('fee_reminders_student_idx').on(t.studentId, t.createdAt),
  ],
);

// ---------- Payroll (step 3, D-038) ----------

export const salaryType = pgEnum('salary_type', [
  'fixed', // monthly salary
  'per_class', // rate × classes taught that month
  'per_hour', // rate × hours worked that month
]);
export const payrollStatus = pgEnum('payroll_status', [
  'draft', // the sheet (classes, hours, bonuses...) is being filled in
  'calculating', // the background job is working out each payslip
  'review', // payslips are ready for the admin to check
  'sending', // payslip emails are queued (maybe for a later date)
  'completed', // every payslip was emailed
]);
export const payslipStatus = pgEnum('payslip_status', [
  'calculated',
  'generated', // the PDF exists
  'emailed',
  'failed',
]);

// Teachers and staff who get paid. A staff login can be linked, but need not be.
export const employees = pgTable(
  'employees',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(), // payslips go here
    phone: text('phone'),
    designation: text('designation').notNull(), // "Physics teacher", "Office staff"
    salaryType: salaryType('salary_type').notNull(),
    rate: money('rate').notNull(), // monthly amount, or per class / per hour
    userId: uuid('user_id').references(() => users.id),
    active: boolean('active').notNull().default(true),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('employees_rate_positive', sql`${t.rate} > 0`),
    unique('employees_email_unique').on(t.email),
  ],
);

// One run per month (UNIQUE period): running payroll twice can't make a second one.
export const payrollRuns = pgTable('payroll_runs', {
  id: id(),
  period: date('period').notNull().unique(), // 2026-12-01
  status: payrollStatus('status').notNull().default('draft'),
  totalGross: money('total_gross').notNull().default('0'),
  totalNet: money('total_net').notNull().default('0'),
  calcJobId: uuid('calc_job_id').references(() => jobs.id),
  emailJobId: uuid('email_job_id').references(() => jobs.id),
  sendAt: timestamp('send_at', { withTimezone: true }), // scheduled payslip email time
  createdBy: uuid('created_by').references(() => users.id), // null = scheduler draft
  calculatedAt: timestamp('calculated_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: createdAt(),
});

// The month's sheet, one row per employee: what the admin types in before running.
export const payrollEntries = pgTable(
  'payroll_entries',
  {
    id: id(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payrollRuns.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    classes: integer('classes').notNull().default(0),
    hours: numeric('hours', { precision: 6, scale: 2 }).notNull().default('0'),
    bonus: money('bonus').notNull().default('0'),
    advance: money('advance').notNull().default('0'), // paid earlier this month, taken back
    deduction: money('deduction').notNull().default('0'),
    note: text('note'),
  },
  (t) => [
    unique('payroll_entries_run_employee_unique').on(t.runId, t.employeeId),
    check(
      'payroll_entries_not_negative',
      sql`${t.classes} >= 0 AND ${t.hours} >= 0 AND ${t.bonus} >= 0 AND ${t.advance} >= 0 AND ${t.deduction} >= 0`,
    ),
  ],
);

// The result: one payslip per employee per run (UNIQUE), recalculated in place.
export const payslips = pgTable(
  'payslips',
  {
    id: id(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payrollRuns.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    salaryType: salaryType('salary_type').notNull(),
    rate: money('rate').notNull(),
    units: numeric('units', { precision: 8, scale: 2 }).notNull(), // 1 month, classes or hours
    base: money('base').notNull(),
    bonus: money('bonus').notNull(),
    advance: money('advance').notNull(),
    deduction: money('deduction').notNull(),
    gross: money('gross').notNull(),
    net: money('net').notNull(),
    fileId: text('file_id'), // payslip PDF in the file store
    status: payslipStatus('status').notNull().default('calculated'),
    error: text('error'),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique('payslips_run_employee_unique').on(t.runId, t.employeeId),
    check('payslips_net_not_negative', sql`${t.net} >= 0`),
  ],
);

// ---------- Refunds (step 5, D-039) ----------

// Money handed back to a guardian for a payment (admin only). The invoice's paid
// amount goes down by the same amount and a ledger row records it, in one transaction.
export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    amount: money('amount').notNull(),
    method: paymentMethod('method').notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('refunds_amount_positive', sql`${t.amount} > 0`),
    index('refunds_payment_idx').on(t.paymentId),
  ],
);
