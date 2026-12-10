import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { logJobEvents } from '../queue/job-logging';
import { DEFAULT_JOB_OPTIONS, IMPORTS_QUEUE } from '../queue/queue.config';
import { ImportRunner } from './import.runner';

@Processor(IMPORTS_QUEUE, { concurrency: 1 })
export class ImportProcessor extends WorkerHost {
  constructor(private readonly runner: ImportRunner) {
    super();
  }

  onApplicationBootstrap() {
    logJobEvents(this.worker, IMPORTS_QUEUE);
  }

  async process(job: Job<{ importJobId: string }>) {
    try {
      return await this.runner.run(job.data.importJobId);
    } catch (err) {
      // Last attempt (or a failure no retry can fix): mark the row failed so the
      // /jobs page shows it. Earlier attempts stay 'processing' and are retried.
      const attempts = job.opts.attempts ?? DEFAULT_JOB_OPTIONS.attempts ?? 1;
      const final =
        err instanceof UnrecoverableError || job.attemptsMade + 1 >= attempts;
      if (final)
        await this.runner.markFailed(
          job.data.importJobId,
          (err as Error).message,
        );
      throw err;
    }
  }
}
