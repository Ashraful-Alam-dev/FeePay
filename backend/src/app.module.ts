import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { HealthModule } from './health/health.module';
import { InvoicesModule } from './invoices/invoices.module';
import { PaymentsModule } from './payments/payments.module';
import { StudentsModule } from './students/students.module';

/** The api process: HTTP only. */
@Module({
  imports: [
    CoreModule,
    // In-memory, per process (D-004). Entries carry their own TTL.
    CacheModule.register({ isGlobal: true }),
    AuthModule,
    HealthModule,
    StudentsModule,
    DashboardModule,
    InvoicesModule,
    PaymentsModule,
  ],
})
export class AppModule {}
