import {
  Controller,
  Get,
  HttpCode,
  Module,
  OnModuleInit,
  Post,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
import { actorName, AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { dhakaToday } from '../common/dates';
import { JobRetryRegistry } from '../jobs/jobs.module';
import { registerQueues } from '../queue/queue.config';
import { RedisService } from '../redis/redis.module';
import { DAILY_TYPE, FeeRemindersService } from './fee-reminders.service';
import { DEFAULT_MONTHLY_LIMIT, smsQuotaKey } from './reminders.processor';
import { SmsSender } from './sms.sender';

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
class RemindersController {
  constructor(
    private readonly reminders: FeeRemindersService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  /** The outbox: every reminder with its status (queued / sent / failed / skipped). */
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.reminders.list(user, { ...q, jobId: q.job });
  }

  @Get('stats')
  async stats(@CurrentUser() user: AuthUser) {
    const used = Number(
      (await this.redis.client
        .get(this.redis.key(smsQuotaKey(dhakaToday().slice(0, 7))))
        .catch(() => '0')) ?? 0,
    );
    const limit = Number(
      this.config.get('REMINDER_MONTHLY_LIMIT') ?? DEFAULT_MONTHLY_LIMIT,
    );
    return this.reminders.stats(user, limit, used);
  }

  /** "Run today's reminders now" for the staff member's batch: the same idempotent run the 08:00 cron does. */
  @Post('run')
  @HttpCode(202)
  async run(@CurrentUser() user: AuthUser) {
    const { job, queued } = await this.reminders.plan(
      dhakaToday(),
      user.id,
      user.batch,
    );
    await this.audit.record({
      actor: user,
      action: 'reminders.run',
      message: `${actorName(user)} ran today's fee reminders for batch ${user.batch}: ${queued} new ${queued === 1 ? 'reminder' : 'reminders'} queued.`,
    });
    return { job, queued };
  }
}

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

  onModuleInit() {
    this.retries.register(DAILY_TYPE, (_job, refs) =>
      this.reminders.retry(refs),
    );
  }
}
