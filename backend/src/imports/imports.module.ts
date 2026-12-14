import { InjectQueue } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsString, Matches } from 'class-validator';
import type { Queue } from 'bullmq';
import { desc } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { jobRuns } from '../db/schema';
import { registerQueues, SCHEDULED_QUEUE } from '../queue/queue.config';
import { JOB_BUILDERS } from '../scheduler/scheduled-jobs';
import { ImportsService } from './imports.service';

class CreateImportDto {
  @IsString()
  @Matches(/^feepay-imports\/[0-9a-f-]{36}(\.csv)?$/, {
    message: 'fileId must come from /imports/sign',
  })
  fileId: string;
}

@Controller()
class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    @Inject(DB) private readonly db: Db,
    @InjectQueue(SCHEDULED_QUEUE) private readonly scheduled: Queue,
  ) {}

  // The browser asks for a signed upload ticket first.
  // Student lists are the staff's; rows outside their batch are rejected by the runner.
  @Roles('staff')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 20, windowMs: 10 * 60 * 1000 })
  @Post('imports/sign')
  @HttpCode(200)
  sign() {
    return this.imports.signUpload();
  }

  // Called once the browser has uploaded to Cloudinary. Answers 202 right away.
  @Roles('staff')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 10, windowMs: 10 * 60 * 1000 })
  @Post('imports')
  @HttpCode(202)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateImportDto) {
    return this.imports.create(user, dto.fileId);
  }

  @Get('imports')
  list() {
    return this.imports.list();
  }

  @Get('imports/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.get(id);
  }

  /** Scheduler run history for the /jobs page (one row per attempt). */
  @Get('job-runs')
  jobRuns() {
    return this.db
      .select()
      .from(jobRuns)
      .orderBy(desc(jobRuns.startedAt))
      .limit(50);
  }

  /**
   * "Run now" on the /jobs page: adds the same job the cron would add today, with the
   * same jobId. So it is safe to click twice, and a run the cron already did today is
   * not repeated (BullMQ keeps finished jobIds for 7 days).
   */
  @Roles('admin')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 20, windowMs: 10 * 60 * 1000 })
  @Post('job-runs/:name/run')
  @HttpCode(202)
  async runNow(@Param('name') name: string) {
    const build = JOB_BUILDERS[name];
    if (!build)
      throw new NotFoundException('There is no scheduled job with that name');
    const job = build();
    const existing = await this.scheduled.getJob(job.jobId);
    if (existing) return { jobId: job.jobId, added: false };
    await this.scheduled.add(job.name, job.data, { jobId: job.jobId });
    trace('queue', `add scheduled/${job.name} jobId=${job.jobId} (Run now)`);
    return { jobId: job.jobId, added: true };
  }
}

@Module({
  imports: [registerQueues()],
  controllers: [ImportsController],
  providers: [ImportsService],
})
export class ImportsModule {}
