import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { keepAliveOnStrayErrors } from './common/error.filter';
import { WorkerModule } from './worker.module';

/**
 * The worker: no HTTP server, only BullMQ workers and cron.
 * enableShutdownHooks: on SIGTERM/Ctrl+C, Nest closes the BullMQ workers, which stop
 * taking new jobs and wait for the active one to finish (rule 9), then the DB pool closes.
 */
keepAliveOnStrayErrors('Worker');

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  Logger.log(
    'Worker started (queues: imports, scheduled; cron in Asia/Dhaka)',
    'Worker',
  );
}

void bootstrap();
