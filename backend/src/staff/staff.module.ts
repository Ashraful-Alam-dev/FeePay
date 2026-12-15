import { Module } from '@nestjs/common';
import { RemindersModule } from '../reminders/reminders.module';
import { MyDayService } from './my-day.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [RemindersModule],
  controllers: [StaffController],
  providers: [StaffService, MyDayService],
})
export class StaffModule {}
