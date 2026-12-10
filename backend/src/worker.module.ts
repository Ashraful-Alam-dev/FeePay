import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { CoreModule } from './core.module';
import { CloudinaryFileStore, FileStore } from './imports/file-store';
import { ImportProcessor } from './imports/import.processor';
import { ImportRunner } from './imports/import.runner';
import { InvoicesService } from './invoices/invoices.service';
import { bullRoot, registerQueues } from './queue/queue.config';
import { CronService } from './scheduler/cron.service';
import { JobRunsService } from './scheduler/job-runs.service';
import { LateFeesService } from './scheduler/late-fees.service';
import { ReminderSender } from './scheduler/reminder.sender';
import { RemindersService } from './scheduler/reminders.service';
import { ScheduledProcessor } from './scheduler/scheduled.processor';
import { ReconcileService } from './worker/reconcile.service';

/** The worker process: runs every job and every cron. No HTTP. */
@Module({
  imports: [
    CoreModule,
    bullRoot('worker'),
    registerQueues(),
    ScheduleModule.forRoot(),
  ],
  providers: [
    { provide: FileStore, useClass: CloudinaryFileStore },
    ImportRunner,
    ImportProcessor,
    InvoicesService,
    LateFeesService,
    RemindersService,
    ReminderSender,
    JobRunsService,
    ScheduledProcessor,
    CronService,
    ReconcileService,
  ],
})
export class WorkerModule {}
