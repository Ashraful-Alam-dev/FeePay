import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { IsIn, Matches } from 'class-validator';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { dhakaToday } from '../common/dates';
import { ReportsService, type ReportKind } from './reports.service';
import { StatementService } from './statement.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class SummaryQuery {
  @Matches(MONTH, { message: 'month must look like 2026-12' })
  month: string = dhakaToday().slice(0, 7);
}

class GenerateDto {
  @IsIn(['income-expense', 'batch-revenue', 'defaulters']) kind: ReportKind;
  @IsIn(['csv', 'pdf']) format: 'csv' | 'pdf';
  @Matches(MONTH, { message: 'from must look like 2026-07' }) from: string;
  @Matches(MONTH, { message: 'to must look like 2026-12' }) to: string;
}

class StatementQuery {
  @Matches(DATE, { message: 'from must be a date like 2026-11-01' })
  from: string;
  @Matches(DATE, { message: 'to must be a date like 2026-11-30' })
  to: string;
}

/** Finance reports and the fee statement: admin only. */
@Roles('admin')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly statement: StatementService,
  ) {}

  /** Cached 5 min in Redis (report:summary:YYYY-MM), cleared by any money change. */
  @Get('finance/summary')
  summary(@Query() q: SummaryQuery) {
    return this.reports.summary(q.month);
  }

  /** Builds the CSV/PDF in the background: 202 with the job; download when done. */
  @Post('finance/generate')
  @HttpCode(202)
  generate(@CurrentUser() user: AuthUser, @Body() dto: GenerateDto) {
    return this.reports.request(user, dto);
  }

  /** The fee statement PDF for a date range, built on request. */
  @Get('statement')
  async statementPdf(
    @CurrentUser() user: AuthUser,
    @Query() q: StatementQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdf = await this.statement.pdf(user, q.from, q.to, req.ip);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="feepay-report-${q.from}-to-${q.to}.pdf"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(pdf);
  }
}
