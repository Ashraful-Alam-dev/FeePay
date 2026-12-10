import { Controller, Get, Module } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser } from '../auth/auth.types';
import { dhakaMonthStart } from '../common/dates';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.dashboard.totals(batchScope(user), dhakaMonthStart());
  }

  @Get('charts')
  charts(@CurrentUser() user: AuthUser) {
    return this.dashboard.charts(batchScope(user), dhakaMonthStart());
  }
}

@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
