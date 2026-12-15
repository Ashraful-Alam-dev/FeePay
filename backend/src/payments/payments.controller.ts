import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';
import type { Response } from 'express';
import type {} from 'multer';
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser, Roles } from '../auth/auth.types';
import { PaymentCorrectionsService } from './corrections.service';
import { PaymentsService } from './payments.service';

class CreatePaymentDto {
  @IsUUID()
  invoiceId: string;

  // A string, never a JS number: "500.50", not 500.5.
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, {
    message: 'amount must be a positive amount like "500" or "500.50"',
  })
  amount: string;

  @IsIn(['cash', 'bkash', 'nagad', 'bank'])
  method: 'cash' | 'bkash' | 'nagad' | 'bank';

  // From a bKash/Nagad/bank receipt. UNIQUE in the table: one screenshot pays one due
  // (D-031). More than the due is accepted; the difference is marked for refund.
  @IsOptional()
  @Matches(/^[A-Z0-9]{8,20}$/, {
    message: 'Transaction ID must be 8-20 capital letters or digits',
  })
  trxId?: string;
}

class RefundDto {
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, {
    message: 'amount must be like "500" or "500.50"',
  })
  amount: string;
  @IsIn(['cash', 'bkash', 'nagad', 'bank'])
  method: 'cash' | 'bkash' | 'nagad' | 'bank';
  @IsString()
  @Length(3, 300)
  reason: string;
}

class VoidDto {
  @IsString()
  @Length(3, 300)
  reason: string;
}

// Only staff take money (D-028); an admin gets 403 here.
@Roles('staff')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Reads a screenshot so the form can fill itself in; records nothing. */
  @Post('read-proof')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('proof', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  readProof(@UploadedFile() file: Express.Multer.File | undefined) {
    return this.payments.readProof(file);
  }

  /** Needs an Idempotency-Key: a double click or retry records one payment. */
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreatePaymentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.payments.record(user, key, dto);
    res.status(result.statusCode);
    return result.body;
  }
}

// Refunds and voids belong with collection: the batch's staff make them, for their own
// students only. The admin sees the payments and the audit trail.
@Roles('staff')
@Controller()
export class PaymentCorrectionsController {
  constructor(private readonly corrections: PaymentCorrectionsService) {}

  @Roles('admin', 'staff')
  @Get('students/:id/payments')
  list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.corrections.forStudent(id, batchScope(user));
  }

  /** Needs an Idempotency-Key: a double click must not refund twice. */
  @Post('payments/:id/refund')
  refund(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: RefundDto,
  ) {
    return this.corrections.refundOnce(user, id, dto, key);
  }

  @Post('payments/:id/void')
  @HttpCode(200)
  void(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDto,
  ) {
    return this.corrections.void(user, id, dto.reason);
  }
}
