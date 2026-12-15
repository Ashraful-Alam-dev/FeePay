import { Module, OnModuleInit } from '@nestjs/common';
import { JobRetryRegistry } from '../jobs/job-retry.registry';
import { registerQueues } from '../queue/queue.config';
import { Mailer } from './mailer';
import { PayrollController } from './payroll.controller';
import { CALC_TYPE, EMAIL_TYPE, PayrollService } from './payroll.service';

@Module({
  imports: [registerQueues()],
  controllers: [PayrollController],
  providers: [PayrollService, Mailer],
  exports: [PayrollService],
})
export class PayrollModule implements OnModuleInit {
  constructor(
    private readonly retries: JobRetryRegistry,
    private readonly payroll: PayrollService,
  ) {}

  /** Wiring: "Retry failed items" on payroll jobs. */
  onModuleInit() {
    this.retries.register(CALC_TYPE, (job, refs) =>
      this.payroll.retryCalc(job, refs),
    );
    this.retries.register(EMAIL_TYPE, (job, refs) =>
      this.payroll.retryEmails(job, refs),
    );
  }
}
