import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { desc } from 'drizzle-orm';
import { trace } from '../common/trace';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobRuns } from '../db/schema';
import { SCHEDULED_QUEUE } from '../queue/queue.config';
import { JOB_BUILDERS } from './scheduled-jobs';

/** The api side of the scheduler: run history and "Run now" for the Jobs page. */
@Injectable()
export class SchedulerService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(SCHEDULED_QUEUE) private readonly scheduled: Queue,
  ) {}

  /** The latest 50 attempts (one job_runs row each), newest first. */
  history() {
    return this.db
      .select()
      .from(jobRuns)
      .orderBy(desc(jobRuns.startedAt))
      .limit(50);
  }

  /**
   * Adds the same job the cron would add today, with the same jobId. So it is safe to
   * click twice, and a run the cron already did today is not repeated (BullMQ keeps
   * finished jobIds for 7 days).
   */
  async runNow(name: string): Promise<{ jobId: string; added: boolean }> {
    const build = JOB_BUILDERS[name];
    if (!build)
      throw new NotFoundException('There is no scheduled job with that name');
    const job = build();
    if (await this.scheduled.getJob(job.jobId))
      return { jobId: job.jobId, added: false };
    await this.scheduled.add(job.name, job.data, { jobId: job.jobId });
    trace('queue', `add scheduled/${job.name} jobId=${job.jobId} (Run now)`);
    return { jobId: job.jobId, added: true };
  }
}
