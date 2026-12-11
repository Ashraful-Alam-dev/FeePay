import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';

export const IMPORTS_QUEUE = 'imports';
export const SCHEDULED_QUEUE = 'scheduled';

// Defaults for every job.
export const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 }, // 5 s, 10 s
  removeOnComplete: { age: 7 * 24 * 3600 }, // keep 7 days: a same-week duplicate add is ignored
  removeOnFail: false, // failed jobs stay for inspection
};

/**
 * Redis options differ by process (see BullMQ's "Going to production" guide).
 * The worker uses maxRetriesPerRequest null, so it waits and reconnects instead of
 * dropping a job. The api has no offline queue and 1 retry, so adding a job while Redis
 * is down fails fast with 503 instead of hanging the request.
 */
export function redisConnection(
  url: string,
  role: 'api' | 'worker',
): ConnectionOptions {
  // Options, not a ready ioredis instance: then BullMQ creates the connections itself
  // and also closes them on shutdown (it never closes an instance passed in).
  return role === 'worker'
    ? { url, maxRetriesPerRequest: null }
    : {
        url,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 3000,
      };
}

export function bullRoot(role: 'api' | 'worker') {
  return BullModule.forRootAsync({
    inject: [ConfigService],
    useFactory: (config: ConfigService) => ({
      connection: redisConnection(config.getOrThrow<string>('REDIS_URL'), role),
      prefix: config.getOrThrow<string>('BULLMQ_PREFIX'),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }),
  });
}

export const registerQueues = () =>
  BullModule.registerQueue({ name: IMPORTS_QUEUE }, { name: SCHEDULED_QUEUE });
