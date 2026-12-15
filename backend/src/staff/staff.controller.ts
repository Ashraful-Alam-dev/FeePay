import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { MyDayService } from './my-day.service';
import { StaffService } from './staff.service';

@Controller('staff')
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly myDay: MyDayService,
  ) {}

  @Roles('admin')
  @Get('performance')
  performance() {
    return this.staff.performanceThisMonth();
  }

  @Roles('staff')
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.myDay.summary(user);
  }

  @Roles('staff')
  @Post('reminders/:studentId')
  @HttpCode(201)
  remind(
    @CurrentUser() user: AuthUser,
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ) {
    return this.myDay.remind(user, studentId);
  }
}
