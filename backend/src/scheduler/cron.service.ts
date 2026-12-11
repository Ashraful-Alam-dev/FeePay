import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Queue } from 'bullmq';
import { SCHEDULED_QUEUE } from '../queue/queue.config';
import {
  dueSoonJob,
  invoicesJob,
  lateFeesJob,
  remindersJob,
  ScheduledJob,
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

  constructor(@InjectQueue(SCHEDULED_QUEUE) private readonly queue: Queue) {}

  @Cron('0 6 1 * *', { name: 'monthly-invoices', timeZone: TZ })
  monthlyInvoices() {
    return this.add(invoicesJob());
  }

  @Cron('0 1 * * *', { name: 'late-fees', timeZone: TZ })
  lateFees() {
    return this.add(lateFeesJob());
  }

  @Cron('0 9 * * *', { name: 'reminders', timeZone: TZ })
  reminders() {
    return this.add(remindersJob());
  }

  @Cron('0 10 * * *', { name: 'due-soon-reminders', timeZone: TZ })
  dueSoonReminders() {
    return this.add(dueSoonJob());
  }

  async add(job: ScheduledJob) {
    await this.queue.add(job.name, job.data, { jobId: job.jobId });
    this.logger.log(`cron added ${job.name} jobId=${job.jobId}`);
  }
}
