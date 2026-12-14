import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { JobsService } from '../jobs/jobs.service';
import { logJobEvents } from '../queue/job-logging';
import { EMAIL_QUEUE, WORK_QUEUE } from '../queue/queue.config';
import { ReportsService, REPORT_JOB } from '../reports/reports.service';
import { CALC_JOB, PayrollService } from './payroll.service';

/**
 * Heavy batch work a person started: payroll calculation and reports. Each job updates
 * its `jobs` row as it goes, so the progress card moves; a crash mid-way resumes
 * (items already done are skipped) on BullMQ's retry.
 */
@Processor(WORK_QUEUE, { concurrency: 2 })
export class WorkProcessor extends WorkerHost {
  private readonly logger = new Logger(WorkProcessor.name);

  constructor(
    private readonly payroll: PayrollService,
    private readonly reports: ReportsService,
    private readonly jobs: JobsService,
  ) {
    super();
  }

  onApplicationBootstrap() {
    logJobEvents(this.worker, WORK_QUEUE);
  }

  async process(job: Job<{ jobId: string; runId?: string; refs?: string[] }>) {
    try {
      if (job.name === CALC_JOB)
        return await this.payroll.calculate(
          job.data.jobId,
          job.data.runId!,
          job.data.refs,
        );
      if (job.name === REPORT_JOB)
        return await this.reports.generate(job.data.jobId);
      throw new Error(`unknown work job ${job.name}`);
    } catch (err) {
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await this.jobs.fail(
          job.data.jobId,
          `Stopped after ${job.attemptsMade + 1} tries: ${(err as Error).message}`,
        );
      }
      this.logger.warn(
        `${job.name} ${job.data.jobId}: ${(err as Error).message}`,
      );
      throw err;
    }
  }
}

/**
 * One payslip email per job, retried 3 times (10 s, 20 s) and rate limited across
 * every worker (EMAIL_PER_MINUTE, default 10 — well under Brevo's free 300 a day).
 */
@Processor(EMAIL_QUEUE, {
  concurrency: 2,
  limiter: {
    max: Number(process.env.EMAIL_PER_MINUTE ?? 10) || 10,
    duration: 60_000,
  },
})
export class EmailProcessor extends WorkerHost {
  constructor(private readonly payroll: PayrollService) {
    super();
  }

  onApplicationBootstrap() {
    logJobEvents(this.worker, EMAIL_QUEUE);
  }

  process(job: Job<{ jobId: string; payslipId: string }>) {
    return this.payroll.emailOne(
      job.data.jobId,
      job.data.payslipId,
      job.attemptsMade + 1,
      job.opts.attempts ?? 1,
    );
  }
}
