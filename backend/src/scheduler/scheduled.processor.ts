import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { InvoicesService } from '../invoices/invoices.service';
import { logJobEvents } from '../queue/job-logging';
import { SCHEDULED_QUEUE } from '../queue/queue.config';
import { JobRunsService } from './job-runs.service';
import { LateFeesService } from './late-fees.service';
import { RemindersService } from './reminders.service';
import {
  APPLY_LATE_FEES,
  GENERATE_INVOICES,
  SEND_REMINDERS,
} from './scheduled-jobs';

/**
 * Runs the 3 scheduled jobs. Each one is safe to run twice (see learning.md);
 * each attempt writes one job_runs row. Dates come from the payload, never "now".
 */
@Processor(SCHEDULED_QUEUE, { concurrency: 1 })
export class ScheduledProcessor extends WorkerHost {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly lateFees: LateFeesService,
    private readonly reminders: RemindersService,
    private readonly runs: JobRunsService,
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

    switch (job.name) {
      case GENERATE_INVOICES:
        return this.runs.track(
          job.name,
          runKey,
          attempt,
          async () => (await this.invoices.generateForPeriod(period!)).created,
        );
      case APPLY_LATE_FEES:
        return this.runs.track(
          job.name,
          runKey,
          attempt,
          async () => (await this.lateFees.apply(today!)).updated,
        );
      case SEND_REMINDERS:
        return this.runs.track(
          job.name,
          runKey,
          attempt,
          async () => (await this.reminders.send(today!)).sent,
        );
      default:
        throw new UnrecoverableError(`unknown scheduled job ${job.name}`);
    }
  }
}
