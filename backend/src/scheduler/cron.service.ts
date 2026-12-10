import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Queue } from 'bullmq';
import { SCHEDULED_QUEUE } from '../queue/queue.config';
import {
  invoicesJob,
  lateFeesJob,
  remindersJob,
  ScheduledJob,
} from './scheduled-jobs';

const TZ = 'Asia/Dhaka';

/**
 * Cron handlers only compute the Dhaka date key, add ONE job and log it.
 * The work itself runs in the processor, with retries.
 * Two workers = every cron fires twice: the jobId and idempotent SQL make the 2nd a no-op.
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

  async add(job: ScheduledJob) {
    await this.queue.add(job.name, job.data, { jobId: job.jobId });
    this.logger.log(`cron added ${job.name} jobId=${job.jobId}`);
  }
}
