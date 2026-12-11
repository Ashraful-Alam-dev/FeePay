import {
  BadRequestException,
  Controller,
  Get,
  Module,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Matches } from 'class-validator';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser, Roles } from '../auth/auth.types';
import { dhakaMonthStart, dhakaToday } from '../common/dates';
import { DashboardService } from './dashboard.service';
import { renderReportPdf } from './report.pdf';
import { ReportService } from './report.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366 * 3;

class ReportQuery {
  @Matches(DATE, { message: 'from must be a date like 2026-11-01' })
  from: string;

  @Matches(DATE, { message: 'to must be a date like 2026-11-30' })
  to: string;
}

// Admin only: staff work from the student pages and don't see totals.
@Roles('admin')
@Controller('dashboard')
class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly reports: ReportService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.dashboard.totals(batchScope(user), dhakaMonthStart());
  }

  @Get('charts')
  charts(@CurrentUser() user: AuthUser) {
    return this.dashboard.charts(batchScope(user), dhakaMonthStart());
  }

  /** The summary report as a PDF for any date range (Dhaka dates, both ends included). */
  @Get('report')
  async report(
    @CurrentUser() user: AuthUser,
    @Query() q: ReportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const from = new Date(`${q.from}T00:00:00Z`);
    const to = new Date(`${q.to}T00:00:00Z`);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from.toISOString().slice(0, 10) !== q.from ||
      to.toISOString().slice(0, 10) !== q.to
    )
      throw new BadRequestException('Please pick real calendar dates');
    if (from > to)
      throw new BadRequestException(
        'The start date must be on or before the end date',
      );
    if ((to.getTime() - from.getTime()) / 86_400_000 > MAX_DAYS)
      throw new BadRequestException('A report can cover at most 3 years');
    if (q.from > dhakaToday())
      throw new BadRequestException('The start date cannot be in the future');

    const pdf = await renderReportPdf(await this.reports.build(q.from, q.to));
    await this.audit.record({
      actor: user,
      action: 'report.download',
      ip: req.ip,
      message: `Admin downloaded the summary report for ${q.from} to ${q.to}`,
    });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="feepay-report-${q.from}-to-${q.to}.pdf"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(pdf);
  }
}

@Module({
  controllers: [DashboardController],
  providers: [DashboardService, ReportService],
  exports: [DashboardService],
})
export class DashboardModule {}
