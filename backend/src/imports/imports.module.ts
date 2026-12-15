import { Module } from '@nestjs/common';
import { registerQueues } from '../queue/queue.config';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({
  imports: [registerQueues()],
  controllers: [ImportsController],
  providers: [ImportsService],
})
export class ImportsModule {}
