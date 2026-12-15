import { Module } from '@nestjs/common';
import { AuditApiModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { HealthModule } from './health/health.module';
import { ImportsModule } from './imports/imports.module';
import { ExpensesModule } from './expenses/expenses.module';
import { RemindersModule } from './reminders/reminders.module';
import { PayrollModule } from './payroll/payroll.module';
import { FinanceReportsModule } from './reports/reports.module';
import { JobsModule } from './jobs/jobs.module';
import { InvoicesModule } from './invoices/invoices.module';
import { PaymentsModule } from './payments/payments.module';
import { bullRoot } from './queue/queue.config';
import { SchedulerApiModule } from './scheduler/scheduler.module';
import { StaffModule } from './staff/staff.module';
import { StudentsModule } from './students/students.module';

/** The api process: HTTP only. It adds jobs but never runs them. */
@Module({
  imports: [
    CoreModule,
    bullRoot('api'),
    AuthModule,
    HealthModule,
    StudentsModule,
    DashboardModule,
    InvoicesModule,
    PaymentsModule,
    ImportsModule,
    AuditApiModule,
    StaffModule,
    JobsModule,
    SchedulerApiModule,
    ExpensesModule,
    RemindersModule,
    PayrollModule,
    FinanceReportsModule,
  ],
})
export class AppModule {}
