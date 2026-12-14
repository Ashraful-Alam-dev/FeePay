import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { keepAliveOnStrayErrors } from './common/error.filter';
import { WorkerModule } from './worker.module';

/**
 * The worker: no HTTP, only BullMQ workers and cron. On SIGTERM/Ctrl+C the shutdown hooks
 * close the workers, which finish the active job first, and then the DB pool closes.
 */
keepAliveOnStrayErrors('Worker');

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  Logger.log(
    'Worker started (queues: imports, scheduled, reminders, work, email; cron in Asia/Dhaka)',
    'Worker',
  );
}

void bootstrap();
