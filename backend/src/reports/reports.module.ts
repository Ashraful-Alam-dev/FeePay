import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  OnModuleInit,
  Post,
  Query,
} from '@nestjs/common';
import { IsIn, Matches } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { dhakaToday } from '../common/dates';
import { JobRetryRegistry } from '../jobs/jobs.module';
import { registerQueues } from '../queue/queue.config';
import {
  REPORT_TYPE,
  ReportsService,
  type ReportKind,
} from './reports.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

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

@Roles('admin')
@Controller('reports/finance')
class FinanceReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Cached 5 min in Redis (report:summary:YYYY-MM), cleared by any money change. */
  @Get('summary')
  summary(@Query() q: SummaryQuery) {
    return this.reports.summary(q.month);
  }

  /** Builds the CSV/PDF in the background: 202 with the job; download when done. */
  @Post('generate')
  @HttpCode(202)
  generate(@CurrentUser() user: AuthUser, @Body() dto: GenerateDto) {
    return this.reports.request(user, dto);
  }
}

@Module({
  imports: [registerQueues()],
  controllers: [FinanceReportsController],
  providers: [ReportsService],
})
export class FinanceReportsModule implements OnModuleInit {
  constructor(
    private readonly retries: JobRetryRegistry,
    private readonly reports: ReportsService,
  ) {}

  onModuleInit() {
    this.retries.register(REPORT_TYPE, (job) => this.reports.retry(job));
  }
}
