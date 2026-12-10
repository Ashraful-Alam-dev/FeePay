import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser, Roles } from '../auth/auth.types';
import { DashboardService } from '../dashboard/dashboard.service';
import { StudentsService } from '../students/students.service';
import { InvoicesService } from './invoices.service';

class CreateInvoiceDto {
  @IsUUID()
  studentId: string;

  @IsIn(['tuition', 'admission', 'exam', 'transport', 'other'])
  feeType: 'tuition' | 'admission' | 'exam' | 'transport' | 'other';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  title?: string;

  @Matches(/^\d{1,10}(\.\d{1,2})?$/, {
    message: 'amount must be like "500" or "500.50"',
  })
  amount: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueDate must be YYYY-MM-DD' })
  dueDate: string;
}

@Controller()
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly students: StudentsService,
    private readonly dashboard: DashboardService,
  ) {}

  @Roles('admin')
  @Post('invoices/generate')
  async generate(@Query('period') period: string) {
    const result = await this.invoices.generateForPeriod(period);
    await this.dashboard.invalidateAll();
    return result;
  }

  @Post('invoices')
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateInvoiceDto) {
    if (Number(dto.amount) <= 0)
      throw new BadRequestException('Amount must be greater than 0');
    const student = await this.students.get(batchScope(user), dto.studentId); // 404 outside the batch
    const inv = await this.invoices.createOne(dto);
    await this.dashboard.invalidate(student.batch);
    return inv;
  }

  @Get('students/:id/invoices')
  async invoicesOf(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.students.get(batchScope(user), id); // 404 if not in the user's batch
    return this.invoices.listForStudent(batchScope(user), id);
  }

  @Get('students/:id/ledger')
  async ledgerOf(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.students.get(batchScope(user), id);
    return this.invoices.ledgerForStudent(batchScope(user), id);
  }
}
