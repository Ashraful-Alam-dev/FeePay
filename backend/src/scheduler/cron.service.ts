import { InjectQueue } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Queue } from 'bullmq';
import { SCHEDULED_QUEUE } from '../queue/queue.config';
import { RedisService } from '../redis/redis.service';
import {
  billsDueSoonJob,
  feeRemindersJob,
  invoicesJob,
  lateFeesJob,
  payrollDraftJob,
  recurringExpensesJob,
  ScheduledJob,
  weeklyCleanupJob,
} from './scheduled-jobs';

const TZ = 'Asia/Dhaka';

/**
 * Cron handlers only work out the Dhaka date key, add one job and log it; the processor
 * does the real work, with retries. With two workers every cron fires twice, but the
 * jobId and idempotent SQL make the second one a no-op.
 */
@Injectable()
export class CronService {
  private readonly logger = new Logger(CronService.name);

  constructor(
    @InjectQueue(SCHEDULED_QUEUE) private readonly queue: Queue,
    private readonly redis: RedisService,
  ) {}

  @Cron('0 6 1 * *', { name: 'monthly-invoices', timeZone: TZ })
  monthlyInvoices() {
    return this.add(invoicesJob());
  }

  @Cron('0 1 * * *', { name: 'late-fees', timeZone: TZ })
  lateFees() {
    return this.add(lateFeesJob());
  }

  @Cron('0 8 * * *', { name: 'fee-reminders', timeZone: TZ })
  feeReminders() {
    return this.add(feeRemindersJob());
  }

  @Cron('30 0 1 * *', { name: 'recurring-expenses', timeZone: TZ })
  recurringExpenses() {
    return this.add(recurringExpensesJob());
  }

  @Cron('45 0 1 * *', { name: 'payroll-draft', timeZone: TZ })
  payrollDraft() {
    return this.add(payrollDraftJob());
  }

  @Cron('0 9 * * *', { name: 'bills-due-soon', timeZone: TZ })
  billsDueSoon() {
    return this.add(billsDueSoonJob());
  }

  @Cron('0 3 * * 0', { name: 'weekly-cleanup', timeZone: TZ })
  weeklyCleanup() {
    return this.add(weeklyCleanupJob());
  }

  /**
   * A Redis lock (SET NX, 10 min) per run: with two worker instances both crons fire,
   * only the first adds the job (D-033). The deterministic jobId is the second guard.
   */
  async add(job: ScheduledJob) {
    trace('cron', `fired ${job.name} → jobId=${job.jobId}`);
    let token: string | null = null;
    try {
      token = await this.redis.lock(`cron:${job.jobId}`, 10 * 60_000);
    } catch (err) {
      this.logger.warn(
        `cron lock unavailable, relying on jobId: ${(err as Error).message}`,
      );
      token = 'no-lock';
    }
    if (!token) {
      this.logger.log(
        `cron ${job.name} jobId=${job.jobId}: another instance has it`,
      );
      return;
    }
    const added = await this.queue.add(job.name, job.data, {
      jobId: job.jobId,
    });
    trace(
      'queue',
      `add scheduled/${job.name} jobId=${job.jobId} (BullMQ ignores a jobId it already has) state=${await added.getState()}`,
    );
    // The lock is left to expire, so a second instance a few seconds late also skips.
  }
}
