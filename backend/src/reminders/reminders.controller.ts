import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { FeeRemindersService } from './fee-reminders.service';

class ListQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
  @IsOptional() @IsIn(['queued', 'sent', 'failed', 'skipped']) status?: string;
  @IsOptional()
  @IsIn(['before_3', 'due_day', 'after_7', 'manual'])
  kind?: string;
  @IsOptional() @IsUUID() job?: string;
}

// Fees and collection are the staff's: reminders are theirs, for their own batch.
@Roles('staff')
@Controller('reminders')
export class RemindersController {
  constructor(private readonly reminders: FeeRemindersService) {}

  /** The outbox: every reminder with its status (queued / sent / failed / skipped). */
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.reminders.list(user, { ...q, jobId: q.job });
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.reminders.statsWithQuota(user);
  }

  /** "Run today's reminders now" for the staff member's batch. */
  @Post('run')
  @HttpCode(202)
  run(@CurrentUser() user: AuthUser) {
    return this.reminders.runForBatch(user);
  }
}
