import { Global, Module } from '@nestjs/common';
import { registerQueues } from '../queue/queue.config';
import { JobBoardService } from './job-board.service';
import { JobEvents } from './job-events';
import { JobRetryRegistry } from './job-retry.registry';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { NotificationsService } from './notifications.service';
import { QueuesService } from './queues.service';

/** Job rows and progress: shared by the api and the worker (both import CoreModule). */
@Global()
@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsCoreModule {}

/** The api side: Jobs page, live events, the bell, the queue page and retries. */
@Global()
@Module({
  imports: [registerQueues()],
  controllers: [JobsController],
  providers: [
    JobEvents,
    JobRetryRegistry,
    JobBoardService,
    NotificationsService,
    QueuesService,
  ],
  exports: [JobRetryRegistry],
})
export class JobsModule {}
