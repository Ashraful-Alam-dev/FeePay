import { dhakaMonthStart, dhakaToday } from '../common/dates';

/** The jobs on the `scheduled` queue, their payloads and deterministic jobIds. */
export const GENERATE_INVOICES = 'generate-invoices';
export const APPLY_LATE_FEES = 'apply-late-fees';
export const SEND_REMINDERS = 'send-reminders';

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

/** reminders-2026-12-10 for the Dhaka day containing `now`. */
export function remindersJob(now = new Date()): ScheduledJob {
  const today = dhakaToday(now);
  return { name: SEND_REMINDERS, data: { today }, jobId: `reminders-${today}` };
}
