import { Logger } from '@nestjs/common';
import type { Job, Worker } from 'bullmq';
import { brief, trace } from '../common/trace';

// Logs every job start, finish and failure with queue, jobId, attempt and duration.
export function logJobEvents(worker: Worker, queue: string): void {
  const logger = new Logger(`Job:${queue}`);
  const ms = (job: Job) =>
    job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : 0;

  worker.on('active', (job) =>
    trace(
      'worker',
      `${queue}: picked ${job.name} id=${job.id} attempt ${job.attemptsMade + 1}/${job.opts.attempts ?? 1} ${brief(job.data, 80)}`,
    ),
  );
  worker.on('completed', (job, result) =>
    trace(
      'worker',
      `${queue}: done ${job.name} id=${job.id} in ${ms(job)}ms result=${brief(result ?? null, 80)}`,
    ),
  );
  worker.on('failed', (job, err) => {
    const left = job ? (job.opts.attempts ?? 1) - job.attemptsMade : 0;
    trace(
      'worker',
      `${queue}: FAILED ${job?.name} id=${job?.id} attempt ${job?.attemptsMade} in ${job ? ms(job) : 0}ms: ${err.message}${left > 0 ? ` → retry with backoff (${left} left)` : ' → no tries left'}`,
    );
    logger.warn(`FAILED ${job?.name} id=${job?.id}: ${err.message}`);
  });
  worker.on('progress', (job, p) =>
    trace(
      'worker',
      `${queue}: progress ${job.name} id=${job.id} ${brief(p, 60)}`,
    ),
  );
  worker.on('error', (err) => logger.error(`worker error: ${err.message}`));
}
