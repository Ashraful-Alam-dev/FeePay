import { Module, OnModuleInit } from '@nestjs/common';
import { JobRetryRegistry } from '../jobs/job-retry.registry';
import { registerQueues } from '../queue/queue.config';
import { DAILY_TYPE, FeeRemindersService } from './fee-reminders.service';
import { RemindersController } from './reminders.controller';
import { SmsSender } from './sms.sender';

@Module({
  imports: [registerQueues()],
  controllers: [RemindersController],
  providers: [FeeRemindersService, SmsSender],
  exports: [FeeRemindersService],
})
export class RemindersModule implements OnModuleInit {
  constructor(
    private readonly retries: JobRetryRegistry,
    private readonly reminders: FeeRemindersService,
  ) {}

  /** Wiring: "Retry failed items" on a daily reminders run. */
  onModuleInit() {
    this.retries.register(DAILY_TYPE, (_job, refs) =>
      this.reminders.retry(refs),
    );
  }
}
