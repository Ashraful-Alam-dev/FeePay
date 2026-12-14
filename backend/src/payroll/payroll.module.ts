import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Module,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { idempotent } from '../common/idempotency';
import { JobRetryRegistry } from '../jobs/jobs.module';
import { registerQueues } from '../queue/queue.config';
import { RedisService } from '../redis/redis.module';
import { Mailer } from './mailer';
import { CALC_TYPE, EMAIL_TYPE, PayrollService } from './payroll.service';
import { BadRequestException } from '@nestjs/common';

const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
const MSG = 'must be an amount like "1500" or "1500.50"';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const period = (month: string) => {
  if (!MONTH.test(month))
    throw new BadRequestException('Month must look like 2026-12');
  return `${month}-01`;
};

class EmployeeDto {
  @IsString() @Length(2, 100) name: string;
  @IsEmail() email: string;
  @IsOptional()
  @Matches(/^01\d{9}$/, { message: 'phone must look like 01712345678' })
  phone?: string;
  @IsString() @Length(2, 80) designation: string;
  @IsIn(['fixed', 'per_class', 'per_hour']) salaryType:
    'fixed' | 'per_class' | 'per_hour';
  @Matches(AMOUNT, { message: `rate ${MSG}` }) rate: string;
  @IsOptional() @IsUUID() userId?: string;
}

class UpdateEmployeeDto {
  @IsOptional() @IsString() @Length(2, 100) name?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Matches(/^01\d{9}$/) phone?: string;
  @IsOptional() @IsString() @Length(2, 80) designation?: string;
  @IsOptional() @IsIn(['fixed', 'per_class', 'per_hour']) salaryType?:
    'fixed' | 'per_class' | 'per_hour';
  @IsOptional() @Matches(AMOUNT, { message: `rate ${MSG}` }) rate?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class EntryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(500) classes?: number;
  @IsOptional()
  @Matches(/^\d{1,3}(\.\d{1,2})?$/, {
    message: 'hours must be like "12" or "12.5"',
  })
  hours?: string;
  @IsOptional() @Matches(AMOUNT, { message: `bonus ${MSG}` }) bonus?: string;
  @IsOptional()
  @Matches(AMOUNT, { message: `advance ${MSG}` })
  advance?: string;
  @IsOptional()
  @Matches(AMOUNT, { message: `deduction ${MSG}` })
  deduction?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class SendDto {
  @IsOptional() @IsISO8601() sendAt?: string;
}

@Roles('admin')
@Controller()
class PayrollController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly redis: RedisService,
  ) {}

  @Get('employees')
  employees() {
    return this.payroll.listEmployees();
  }

  @Post('employees')
  createEmployee(@CurrentUser() user: AuthUser, @Body() dto: EmployeeDto) {
    return this.payroll.createEmployee(user, dto);
  }

  @Patch('employees/:id')
  updateEmployee(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.payroll.updateEmployee(user, id, dto);
  }

  @Get('payroll/runs')
  runs() {
    return this.payroll.listRuns();
  }

  @Get('payroll/runs/:month')
  run(@Param('month') month: string) {
    return this.payroll.getRun(period(month));
  }

  /** Opens the month's sheet (the 1st-of-month cron does the same). */
  @Post('payroll/runs/:month/draft')
  @HttpCode(200)
  async draft(@CurrentUser() user: AuthUser, @Param('month') month: string) {
    await this.payroll.ensureDraft(period(month), user.id);
    return this.payroll.getRun(period(month));
  }

  @Patch('payroll/runs/:month/entries/:employeeId')
  entry(
    @CurrentUser() user: AuthUser,
    @Param('month') month: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: EntryDto,
  ) {
    return this.payroll.updateEntry(user, period(month), employeeId, dto);
  }

  /** "Run payroll for [month]": 202 with the job to watch. Needs an Idempotency-Key. */
  @Post('payroll/runs/:month/run')
  @HttpCode(202)
  start(
    @CurrentUser() user: AuthUser,
    @Param('month') month: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    const p = period(month);
    return idempotent(this.redis, 'payroll-run', user, key, { p }, () =>
      this.payroll.run(user, p),
    );
  }

  /** "Send payslips" (confirmed in the UI): one email job each, now or at `sendAt`. */
  @Post('payroll/runs/:month/send')
  @HttpCode(202)
  send(
    @CurrentUser() user: AuthUser,
    @Param('month') month: string,
    @Body() dto: SendDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    const p = period(month);
    const sendAt = dto.sendAt ? new Date(dto.sendAt) : undefined;
    if (sendAt && sendAt.getTime() > Date.now() + 31 * 86_400_000)
      throw new BadRequestException('Schedule at most a month ahead');
    return idempotent(
      this.redis,
      'payroll-send',
      user,
      key,
      { p, sendAt: dto.sendAt ?? null },
      () =>
        this.payroll.send(
          user,
          p,
          sendAt && sendAt.getTime() > Date.now() ? sendAt : undefined,
        ),
    );
  }

  @Get('payroll/payslips/:id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { name, stream } = await this.payroll.payslipFile(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    stream.pipe(res);
  }
}

@Module({
  imports: [registerQueues()],
  controllers: [PayrollController],
  providers: [PayrollService, Mailer],
  exports: [PayrollService],
})
export class PayrollModule implements OnModuleInit {
  constructor(
    private readonly retries: JobRetryRegistry,
    private readonly payroll: PayrollService,
  ) {}

  onModuleInit() {
    this.retries.register(CALC_TYPE, (job, refs) =>
      this.payroll.retryCalc(job, refs),
    );
    this.retries.register(EMAIL_TYPE, (job, refs) =>
      this.payroll.retryEmails(job, refs),
    );
  }
}
