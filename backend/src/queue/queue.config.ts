import { BullModule } from '@nestjs/bullmq';
import {
  DynamicModule,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';
import { ConfigService } from '@nestjs/config';
import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';

export const IMPORTS_QUEUE = 'imports';
export const SCHEDULED_QUEUE = 'scheduled';
/** Batch work a person starts: payroll calculation, reports. */
export const WORK_QUEUE = 'work';
/** One job per payslip email (Brevo), rate limited. */
export const EMAIL_QUEUE = 'email';
/** One job per fee reminder (fake SMS outbox), rate limited. */
export const REMINDERS_QUEUE = 'reminders';
export const ALL_QUEUES = [
  IMPORTS_QUEUE,
  SCHEDULED_QUEUE,
  WORK_QUEUE,
  EMAIL_QUEUE,
  REMINDERS_QUEUE,
] as const;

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
    ? { ...(url ? { url } : {}), maxRetriesPerRequest: null }
    : {
        ...(url ? { url } : {}),
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 3000,
      };
}

const BULL_CONNECTION = Symbol('BULL_CONNECTION');

/** Closes the shared queue connection after every queue and worker has closed. */
@Injectable()
class BullConnectionCloser implements OnApplicationShutdown {
  constructor(@Inject(BULL_CONNECTION) private readonly conn: Redis) {}
  async onApplicationShutdown() {
    await this.conn.quit().catch(() => this.conn.disconnect());
  }
}

@Module({})
class BullConnectionModule {
  static for(role: 'api' | 'worker'): DynamicModule {
    return {
      module: BullConnectionModule,
      providers: [
        {
          provide: BULL_CONNECTION,
          inject: [ConfigService],
          useFactory: (config: ConfigService) =>
            new Redis(
              config.getOrThrow<string>('REDIS_URL'),
              redisConnection('', role) as RedisOptions,
            ),
        },
        BullConnectionCloser,
      ],
      exports: [BULL_CONNECTION],
    };
  }
}

/**
 * One Redis connection per process for every queue (D-033). Redis Cloud's free plan
 * allows ~30 connections and BullMQ would otherwise open one per Queue instance; a
 * worker still opens one extra blocking connection per queue it consumes.
 */
export function bullRoot(role: 'api' | 'worker') {
  return BullModule.forRootAsync({
    imports: [BullConnectionModule.for(role)],
    inject: [ConfigService, BULL_CONNECTION],
    useFactory: (config: ConfigService, connection: Redis) => ({
      connection,
      prefix: config.getOrThrow<string>('BULLMQ_PREFIX'),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }),
  });
}

export const registerQueues = () =>
  BullModule.registerQueue(...ALL_QUEUES.map((name) => ({ name })));
