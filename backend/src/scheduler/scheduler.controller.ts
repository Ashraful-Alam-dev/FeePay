import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/auth.types';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { SchedulerService } from './scheduler.service';

@Controller('job-runs')
export class SchedulerController {
  constructor(private readonly scheduler: SchedulerService) {}

  /** Scheduler run history for the Jobs page (one row per attempt). */
  @Get()
  history() {
    return this.scheduler.history();
  }

  /** "Run now" on the Jobs page. */
  @Roles('admin')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 20, windowMs: 10 * 60 * 1000 })
  @Post(':name/run')
  @HttpCode(202)
  runNow(@Param('name') name: string) {
    return this.scheduler.runNow(name);
  }
}
