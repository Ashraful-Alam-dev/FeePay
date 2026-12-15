import { Module } from '@nestjs/common';
import { DashboardModule } from '../dashboard/dashboard.module';
import { StudentsModule } from '../students/students.module';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';
import { StudentBillingService } from './student-billing.service';

@Module({
  imports: [StudentsModule, DashboardModule],
  controllers: [InvoicesController],
  providers: [InvoicesService, StudentBillingService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
