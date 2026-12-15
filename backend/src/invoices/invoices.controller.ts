import {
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
import { CurrentUser, Roles } from '../auth/auth.types';
import { type FeeType, StudentBillingService } from './student-billing.service';

class CreateInvoiceDto {
  @IsUUID()
  studentId: string;

  @IsIn(['tuition', 'admission', 'exam', 'transport', 'other'])
  feeType: FeeType;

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
  constructor(private readonly billing: StudentBillingService) {}

  // Fees are the staff's: a staff member generates the month for their own batch.
  @Roles('staff')
  @Post('invoices/generate')
  generate(@CurrentUser() user: AuthUser, @Query('period') period: string) {
    return this.billing.generateForBatch(user, period);
  }

  // Staff bill their own batch; the admin oversees (D-029).
  @Roles('staff')
  @Post('invoices')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateInvoiceDto) {
    return this.billing.create(user, dto);
  }

  @Get('students/:id/invoices')
  invoicesOf(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billing.invoicesOf(user, id);
  }

  @Get('students/:id/ledger')
  ledgerOf(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billing.ledgerOf(user, id);
  }
}
