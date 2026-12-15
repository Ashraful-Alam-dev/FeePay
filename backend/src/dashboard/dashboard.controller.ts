import { Controller, Get } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser, Roles } from '../auth/auth.types';
import { DashboardService } from './dashboard.service';

// Admin only: staff work from My collections and the student pages.
@Roles('admin')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  totals(@CurrentUser() user: AuthUser) {
    return this.dashboard.totalsThisMonth(batchScope(user));
  }

  @Get('charts')
  charts(@CurrentUser() user: AuthUser) {
    return this.dashboard.chartsThisMonth(batchScope(user));
  }
}
