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
import {
  actorName,
  AuditService,
  bdt,
  monthName,
} from '../audit/audit.service';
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

const FEE_LABELS = {
  tuition: 'Tuition',
  admission: 'Admission fee',
  exam: 'Exam fee',
  transport: 'Transport fee',
  other: 'Other fee',
} as const;

@Controller()
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly students: StudentsService,
    private readonly dashboard: DashboardService,
    private readonly audit: AuditService,
  ) {}

  // Fees are the staff's: a staff member generates the month for their own batch.
  @Roles('staff')
  @Post('invoices/generate')
  async generate(
    @CurrentUser() user: AuthUser,
    @Query('period') period: string,
  ) {
    const result = await this.invoices.generateForPeriod(period, user.batch);
    await this.dashboard.invalidateAll();
    await this.audit.record({
      actor: user,
      action: 'invoices.generated',
      message:
        result.created > 0
          ? `${result.created} tuition invoices for ${monthName(period)} (batch ${user.batch}) created by ${actorName(user)}`
          : `${actorName(user)} ran tuition invoices for ${monthName(period)} (batch ${user.batch}); every student already had one`,
    });
    return result;
  }

  // Staff bill their own batch; the admin oversees (D-029).
  @Roles('staff')
  @Post('invoices')
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateInvoiceDto) {
    if (Number(dto.amount) <= 0)
      throw new BadRequestException('Amount must be greater than 0');
    const student = await this.students.get(batchScope(user), dto.studentId); // 404 outside the batch
    const inv = await this.invoices.createOne(dto);
    await this.dashboard.invalidate(student.batch);
    const what = dto.title?.trim() || FEE_LABELS[dto.feeType];
    await this.audit.record({
      actor: user,
      action: 'invoice.created',
      targetId: inv.id,
      message: `New invoice "${what}" of ${bdt(inv.amountDue)} created for ${student.studentCode} (${student.name}) by ${actorName(user)}`,
    });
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
