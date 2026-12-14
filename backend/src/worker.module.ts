import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { CoreModule } from './core.module';
import { ImportProcessor } from './imports/import.processor';
import { ImportRunner } from './imports/import.runner';
import { InvoicesService } from './invoices/invoices.service';
import { bullRoot, registerQueues } from './queue/queue.config';
import { RecurringBillsService } from './expenses/expenses.service';
import { CleanupService } from './scheduler/cleanup.service';
import { CronService } from './scheduler/cron.service';
import { JobRunsService } from './scheduler/job-runs.service';
import { LateFeesService } from './scheduler/late-fees.service';
import { FeeRemindersService } from './reminders/fee-reminders.service';
import { Mailer } from './payroll/mailer';
import { EmailProcessor, WorkProcessor } from './payroll/payroll.processors';
import { PayrollService } from './payroll/payroll.service';
import { ReportsService } from './reports/reports.service';
import { RemindersProcessor } from './reminders/reminders.processor';
import { SmsSender } from './reminders/sms.sender';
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
    ImportRunner,
    ImportProcessor,
    InvoicesService,
    LateFeesService,
    FeeRemindersService,
    SmsSender,
    RemindersProcessor,
    PayrollService,
    Mailer,
    ReportsService,
    WorkProcessor,
    EmailProcessor,
    JobRunsService,
    RecurringBillsService,
    CleanupService,
    ScheduledProcessor,
    CronService,
    ReconcileService,
  ],
})
export class WorkerModule {}
