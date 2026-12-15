import { Module, OnModuleInit } from '@nestjs/common';
import { JobRetryRegistry } from '../jobs/job-retry.registry';
import { registerQueues } from '../queue/queue.config';
import { ReportsController } from './reports.controller';
import { REPORT_TYPE, ReportsService } from './reports.service';
import { StatementService } from './statement.service';

@Module({
  imports: [registerQueues()],
  controllers: [ReportsController],
  providers: [ReportsService, StatementService],
})
export class FinanceReportsModule implements OnModuleInit {
  constructor(
    private readonly retries: JobRetryRegistry,
    private readonly reports: ReportsService,
  ) {}

  /** Wiring: "Retry failed items" on a report job re-queues it. */
  onModuleInit() {
    this.retries.register(REPORT_TYPE, (job) => this.reports.retry(job));
  }
}
