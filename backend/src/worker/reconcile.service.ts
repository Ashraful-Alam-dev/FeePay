import { InjectQueue } from '@nestjs/bullmq';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { importJobs } from '../db/schema';
import { IMPORTS_QUEUE, SCHEDULED_QUEUE } from '../queue/queue.config';
import { invoicesJob, lateFeesJob } from '../scheduler/scheduled-jobs';

/**
 * Rule 7: PostgreSQL is the to-do list, Redis is only the delivery van.
 * On every worker start, re-add work that PostgreSQL says is unfinished:
 * - imports still 'queued' / 'processing' (Redis wiped, API crashed before adding, ...)
 * - this month's invoices and today's late fees (catch-up for a missed cron).
 * Re-adding is harmless: same jobIds, and every processor is idempotent.
 */
@Injectable()
export class ReconcileService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReconcileService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(IMPORTS_QUEUE) private readonly imports: Queue,
    @InjectQueue(SCHEDULED_QUEUE) private readonly scheduled: Queue,
  ) {}

  async onApplicationBootstrap() {
    await this.reconcile();
  }

  async reconcile(now = new Date()): Promise<{ imports: number }> {
    const unfinished = await this.db
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(inArray(importJobs.status, ['queued', 'processing']));
    for (const { id } of unfinished) {
      await this.imports.add(
        'import-students',
        { importJobId: id },
        { jobId: `import-${id}` },
      );
    }
    for (const job of [invoicesJob(now), lateFeesJob(now)]) {
      await this.scheduled.add(job.name, job.data, { jobId: job.jobId });
    }
    this.logger.log(
      `reconcile: re-added ${unfinished.length} import(s), ${invoicesJob(now).jobId}, ${lateFeesJob(now).jobId}`,
    );
    return { imports: unfinished.length };
  }
}
