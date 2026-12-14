import { dhakaMonthStart, dhakaToday } from '../common/dates';

/** The jobs on the `scheduled` queue, their payloads and deterministic jobIds. */
export const GENERATE_INVOICES = 'generate-invoices';
export const APPLY_LATE_FEES = 'apply-late-fees';
export const FEE_REMINDERS = 'fee-reminders';
export const RECURRING_EXPENSES = 'recurring-expenses';
export const BILLS_DUE_SOON = 'bills-due-soon';
export const WEEKLY_CLEANUP = 'weekly-cleanup';
export const PAYROLL_DRAFT = 'payroll-draft';

export interface ScheduledJob {
  name: string;
  data: { period: string } | { today: string };
  jobId: string; // uses '-', never ':' and never digits only (BullMQ rule)
}

/** invoices-2026-12 for the Dhaka month containing `now`. */
export function invoicesJob(now = new Date()): ScheduledJob {
  const period = dhakaMonthStart(now);
  return {
    name: GENERATE_INVOICES,
    data: { period },
    jobId: `invoices-${period.slice(0, 7)}`,
  };
}

/** late-fees-2026-12-10 for the Dhaka day containing `now`. */
export function lateFeesJob(now = new Date()): ScheduledJob {
  const today = dhakaToday(now);
  return {
    name: APPLY_LATE_FEES,
    data: { today },
    jobId: `late-fees-${today}`,
  };
}

/** fee-reminders-2026-12-10: 3 days before, on, and 7 days after each due date (08:00). */
export function feeRemindersJob(now = new Date()): ScheduledJob {
  const today = dhakaToday(now);
  return {
    name: FEE_REMINDERS,
    data: { today },
    jobId: `fee-reminders-${today}`,
  };
}

/** recurring-2026-12: this month's rent, internet... (1st of the month). */
export function recurringExpensesJob(now = new Date()): ScheduledJob {
  const period = dhakaMonthStart(now);
  return {
    name: RECURRING_EXPENSES,
    data: { period },
    jobId: `recurring-${period.slice(0, 7)}`,
  };
}

/** bills-due-2026-12-10: bell notification for bills due within 3 days. */
export function billsDueSoonJob(now = new Date()): ScheduledJob {
  const today = dhakaToday(now);
  return { name: BILLS_DUE_SOON, data: { today }, jobId: `bills-due-${today}` };
}

/** cleanup-2026-12-13: expired temp files and old finished jobs (weekly). */
export function weeklyCleanupJob(now = new Date()): ScheduledJob {
  const today = dhakaToday(now);
  return { name: WEEKLY_CLEANUP, data: { today }, jobId: `cleanup-${today}` };
}

/** payroll-draft-2026-12: opens the month's payroll sheet; the admin reviews and runs it. */
export function payrollDraftJob(now = new Date()): ScheduledJob {
  const period = dhakaMonthStart(now);
  return {
    name: PAYROLL_DRAFT,
    data: { period },
    jobId: `payroll-draft-${period.slice(0, 7)}`,
  };
}

/** Each job's builder by name, for the "Run now" button on the /jobs page. */
export const JOB_BUILDERS: Record<string, (now?: Date) => ScheduledJob> = {
  [GENERATE_INVOICES]: invoicesJob,
  [APPLY_LATE_FEES]: lateFeesJob,
  [FEE_REMINDERS]: feeRemindersJob,
  [RECURRING_EXPENSES]: recurringExpensesJob,
  [BILLS_DUE_SOON]: billsDueSoonJob,
  [WEEKLY_CLEANUP]: weeklyCleanupJob,
  [PAYROLL_DRAFT]: payrollDraftJob,
};
