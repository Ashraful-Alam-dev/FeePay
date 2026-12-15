import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Patch,
  PipeTransform,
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
import { PayrollService } from './payroll.service';

const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
const MSG = 'must be an amount like "1500" or "1500.50"';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** ":month" in the URL ("2026-12") → the period date "2026-12-01". */
@Injectable()
class MonthPipe implements PipeTransform<string, string> {
  transform(month: string) {
    if (!MONTH.test(month))
      throw new BadRequestException('Month must look like 2026-12');
    return `${month}-01`;
  }
}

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
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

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
  run(@Param('month', MonthPipe) period: string) {
    return this.payroll.getRun(period);
  }

  /** Opens the month's sheet (the 1st-of-month cron does the same). */
  @Post('payroll/runs/:month/draft')
  @HttpCode(200)
  draft(
    @CurrentUser() user: AuthUser,
    @Param('month', MonthPipe) period: string,
  ) {
    return this.payroll.openDraft(period, user.id);
  }

  @Patch('payroll/runs/:month/entries/:employeeId')
  entry(
    @CurrentUser() user: AuthUser,
    @Param('month', MonthPipe) period: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: EntryDto,
  ) {
    return this.payroll.updateEntry(user, period, employeeId, dto);
  }

  /** "Run payroll for [month]": 202 with the job to watch. Needs an Idempotency-Key. */
  @Post('payroll/runs/:month/run')
  @HttpCode(202)
  start(
    @CurrentUser() user: AuthUser,
    @Param('month', MonthPipe) period: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.payroll.startRun(user, period, key);
  }

  /** "Send payslips" (confirmed in the UI): one email job each, now or at `sendAt`. */
  @Post('payroll/runs/:month/send')
  @HttpCode(202)
  send(
    @CurrentUser() user: AuthUser,
    @Param('month', MonthPipe) period: string,
    @Body() dto: SendDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.payroll.scheduleSend(user, period, dto.sendAt, key);
  }

  @Get('payroll/payslips/:id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { name, stream } = await this.payroll.payslipFile(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    stream.pipe(res);
  }
}
