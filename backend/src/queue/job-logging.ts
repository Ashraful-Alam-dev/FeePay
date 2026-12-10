import { Logger } from '@nestjs/common';
import type { Job, Worker } from 'bullmq';

/** Rule 10: every job start / finish / failure is logged with queue, jobId, attempt, duration. */
export function logJobEvents(worker: Worker, queue: string): void {
  const logger = new Logger(`Job:${queue}`);
  const ms = (job: Job) =>
    job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : 0;

  worker.on('active', (job) =>
    logger.log(
      `start ${job.name} id=${job.id} attempt=${job.attemptsMade + 1}`,
    ),
  );
  worker.on('completed', (job, result) =>
    logger.log(
      `done ${job.name} id=${job.id} attempt=${job.attemptsMade} ${ms(job)}ms result=${JSON.stringify(result)}`,
    ),
  );
  worker.on('failed', (job, err) =>
    logger.warn(
      `FAILED ${job?.name} id=${job?.id} attempt=${job?.attemptsMade} ${job ? ms(job) : 0}ms: ${err.message}`,
    ),
  );
  worker.on('error', (err) => logger.error(`worker error: ${err.message}`));
}
