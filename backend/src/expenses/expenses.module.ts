import { Module } from '@nestjs/common';
import { DashboardModule } from '../dashboard/dashboard.module';
import {
  ExpensesController,
  RecurringBillsController,
} from './expenses.controller';
import { ExpensesService, RecurringBillsService } from './expenses.service';

@Module({
  imports: [DashboardModule],
  controllers: [ExpensesController, RecurringBillsController],
  providers: [ExpensesService, RecurringBillsService],
  exports: [RecurringBillsService],
})
export class ExpensesModule {}
