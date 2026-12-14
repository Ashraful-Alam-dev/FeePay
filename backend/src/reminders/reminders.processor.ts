import { Processor, WorkerHost } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { DelayedError, Job } from 'bullmq';
import { dhakaToday } from '../common/dates';
import { logJobEvents } from '../queue/job-logging';
import { REMINDERS_QUEUE } from '../queue/queue.config';
import { RedisService } from '../redis/redis.module';
import { FeeRemindersService } from './fee-reminders.service';

export const smsQuotaKey = (month: string) => `quota:sms:${month}`;
export const DEFAULT_MONTHLY_LIMIT = 300;

/** Start of next month in Dhaka (UTC+6, no DST), as a timestamp. */
function nextMonthStart(today: string): number {
  const [y, m] = today.split('-').map(Number);
  const next =
    m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return Date.parse(`${next}T08:00:00+06:00`);
}

/**
 * Sends fee reminders, one queue job each (D-037).
 * - Retries: 3 attempts, exponential backoff (set when the job is added).
 * - Rate limit: at most 30 a minute across all workers (BullMQ limiter, in Redis), and
 *   the provider's monthly cap (REMINDER_MONTHLY_LIMIT, default 300): a reminder over
 *   the cap is moved to the 1st of next month instead of failing.
 */
@Processor(REMINDERS_QUEUE, {
  concurrency: 4,
  limiter: { max: 30, duration: 60_000 },
})
export class RemindersProcessor extends WorkerHost {
  private readonly limit: number;

  constructor(
    private readonly reminders: FeeRemindersService,
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    super();
    this.limit = Number(
      config.get('REMINDER_MONTHLY_LIMIT') ?? DEFAULT_MONTHLY_LIMIT,
    );
  }

  onApplicationBootstrap() {
    logJobEvents(this.worker, REMINDERS_QUEUE);
  }

  async process(
    job: Job<{ reminderId: string; counted?: boolean }>,
    token?: string,
  ) {
    if (!job.data.counted) {
      const today = dhakaToday();
      const key = this.redis.key(smsQuotaKey(today.slice(0, 7)));
      const used = await this.redis.client.incr(key);
      if (used === 1) await this.redis.client.expire(key, 40 * 24 * 3600);
      if (used > this.limit) {
        await this.redis.client.decr(key);
        await job.moveToDelayed(nextMonthStart(today), token);
        throw new DelayedError(); // not a failure: it runs next month
      }
      await job.updateData({ ...job.data, counted: true });
    }
    return this.reminders.deliver(
      job.data.reminderId,
      job.attemptsMade + 1,
      job.opts.attempts ?? 1,
    );
  }
}
