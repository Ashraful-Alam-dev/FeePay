import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { AuditService, monthName } from '../audit/audit.service';
import { InvoicesService } from '../invoices/invoices.service';
import { logJobEvents } from '../queue/job-logging';
import { DEFAULT_JOB_OPTIONS, SCHEDULED_QUEUE } from '../queue/queue.config';
import { RecurringBillsService } from '../expenses/expenses.service';
import { PayrollService } from '../payroll/payroll.service';
import { CleanupService } from './cleanup.service';
import { JobRunsService } from './job-runs.service';
import { LateFeesService } from './late-fees.service';
import { FeeRemindersService } from '../reminders/fee-reminders.service';
import {
  APPLY_LATE_FEES,
  BILLS_DUE_SOON,
  FEE_REMINDERS,
  PAYROLL_DRAFT,
  RECURRING_EXPENSES,
  WEEKLY_CLEANUP,
  GENERATE_INVOICES,
} from './scheduled-jobs';

/**
 * Runs the 4 scheduled jobs. Each one is safe to run twice (see learning.md);
 * each attempt writes one job_runs row. Dates come from the payload, never "now".
 */
@Processor(SCHEDULED_QUEUE, { concurrency: 1 })
export class ScheduledProcessor extends WorkerHost {
  constructor(
    readonly invoices: InvoicesService,
    readonly lateFees: LateFeesService,
    readonly reminders: FeeRemindersService,
    readonly bills: RecurringBillsService,
    readonly cleanup: CleanupService,
    readonly payroll: PayrollService,
    private readonly runs: JobRunsService,
    private readonly audit: AuditService,
  ) {
    super();
  }

  onApplicationBootstrap() {
    logJobEvents(this.worker, SCHEDULED_QUEUE);
  }

  async process(
    job: Job<{ period?: string; today?: string }>,
  ): Promise<number> {
    const runKey = job.id ?? job.name;
    const attempt = job.attemptsMade + 1;
    const { period, today } = job.data;
    const work = WORK[job.name];
    if (!work)
      throw new UnrecoverableError(`unknown scheduled job ${job.name}`);

    try {
      const rows = await this.runs.track(job.name, runKey, attempt, () =>
        work.run(this, period!, today!),
      );
      // A repeat run changes nothing (rows = 0), so it adds no audit line.
      if (rows > 0) {
        await this.audit.record({
          actor: 'system',
          action: `job.${job.name}`,
          message: work.done(rows, period!, today!),
        });
      }
      return rows;
    } catch (err) {
      const attempts = job.opts?.attempts ?? DEFAULT_JOB_OPTIONS.attempts ?? 1;
      if (err instanceof UnrecoverableError || attempt >= attempts) {
        await this.audit.record({
          actor: 'system',
          action: `job.${job.name}`,
          outcome: 'failed',
          message: `${work.label} failed after ${attempt} ${attempt === 1 ? 'try' : 'tries'}. Nothing was half-done; see the Jobs page for details.`,
        });
      }
      throw err;
    }
  }
}

const WORK: Record<
  string,
  {
    label: string;
    run: (
      p: ScheduledProcessor,
      period: string,
      today: string,
    ) => Promise<number>;
    done: (rows: number, period: string, today: string) => string;
  }
> = {
  [GENERATE_INVOICES]: {
    label: 'Monthly tuition invoicing',
    run: async (p, period) =>
      (await p.invoices.generateForPeriod(period)).created,
    done: (n, period) =>
      `${n} tuition invoices for ${monthName(period)} created automatically`,
  },
  [APPLY_LATE_FEES]: {
    label: 'The daily late-fee check',
    run: async (p, _period, today) => (await p.lateFees.apply(today)).updated,
    done: (n) =>
      `Late fee added to ${n} ${n === 1 ? 'invoice that is' : 'invoices that are'} past the due date`,
  },
  [FEE_REMINDERS]: {
    label: 'The daily fee reminders',
    run: async (p, _period, today) => (await p.reminders.plan(today)).queued,
    done: (n) =>
      `${n} fee ${n === 1 ? 'reminder' : 'reminders'} queued for guardians (3 days before, on, or 7 days after the due date)`,
  },
  [RECURRING_EXPENSES]: {
    label: 'Creating the monthly bills',
    run: async (p, period) => (await p.bills.generate(period)).created,
    done: (n, period) =>
      `${n} monthly ${n === 1 ? 'bill' : 'bills'} (rent, internet...) for ${monthName(period)} created automatically`,
  },
  [BILLS_DUE_SOON]: {
    label: 'The daily due-bill check',
    run: (p, _period, today) => p.bills.notifyDueSoon(today),
    done: (n) =>
      `${n} ${n === 1 ? 'bill is' : 'bills are'} due within 3 days; admins were notified`,
  },
  [PAYROLL_DRAFT]: {
    label: 'Opening the monthly payroll',
    run: async (p, period) => {
      const before = await p.payroll.listRuns();
      await p.payroll.ensureDraft(period);
      return before.some((r) => r.period === period) ? 0 : 1;
    },
    done: (_n, period) =>
      `Payroll sheet for ${monthName(period)} opened as a draft. Fill in classes, hours and bonuses, then run it.`,
  },
  [WEEKLY_CLEANUP]: {
    label: 'The weekly cleanup',
    run: (p, _period, today) => p.cleanup.run(today),
    done: (n) =>
      `Weekly cleanup removed ${n} expired files and old finished jobs`,
  },
};
