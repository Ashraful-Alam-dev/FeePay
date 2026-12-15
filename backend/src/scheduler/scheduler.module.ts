import { Module } from '@nestjs/common';
import { registerQueues } from '../queue/queue.config';
import { SchedulerController } from './scheduler.controller';
import { SchedulerService } from './scheduler.service';

/**
 * The api side of the scheduler (history, "Run now"). The crons themselves run only
 * in the worker (WorkerModule).
 */
@Module({
  imports: [registerQueues()],
  controllers: [SchedulerController],
  providers: [SchedulerService],
})
export class SchedulerApiModule {}
