import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { AuditApiModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { HealthModule } from './health/health.module';
import { ImportsModule } from './imports/imports.module';
import { InvoicesModule } from './invoices/invoices.module';
import { PaymentsModule } from './payments/payments.module';
import { bullRoot } from './queue/queue.config';
import { StaffModule } from './staff/staff.module';
import { StudentsModule } from './students/students.module';

/** The api process: HTTP only. It adds jobs but never runs them. */
@Module({
  imports: [
    CoreModule,
    // In-memory, per process (D-004). Entries carry their own TTL.
    CacheModule.register({ isGlobal: true }),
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
  ],
})
export class AppModule {}
