import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UnprocessableEntityException,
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
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser, Roles } from '../auth/auth.types';
import { DashboardModule } from '../dashboard/dashboard.module';
import { idempotent } from '../common/idempotency';
import { RedisService } from '../redis/redis.module';
import { PaymentCorrectionsService } from './corrections.service';
import { LedgerWriter } from './ledger.writer';
import { PaymentsService } from './payments.service';
import { ProofReader } from './proof.reader';
import type {} from 'multer';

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

// Only staff take money (D-028); an admin gets 403 here.
@Roles('staff')
@Controller('payments')
class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly proofs: ProofReader,
  ) {}

  /**
   * Reads a screenshot and returns what it found (amount, method, TrxID) so the form
   * can fill itself in. Nothing is recorded here: staff check the values and submit
   * the payment themselves (D-026, replaces the automatic approval of D-024).
   */
  @Post('read-proof')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('proof', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  async readProof(@UploadedFile() file: Express.Multer.File | undefined) {
    if (!file || !/^image\/(png|jpe?g|webp)$/.test(file.mimetype)) {
      throw new BadRequestException('Upload a PNG, JPG or WEBP screenshot');
    }
    const read = await this.proofs.read(file.buffer);
    if (!read.trxId && !read.amount) {
      throw new UnprocessableEntityException(
        'Could not read an amount or a transaction ID from the screenshot. Enter them by hand.',
      );
    }
    if (read.trxId && (await this.payments.trxIdUsed(read.trxId))) {
      throw new ConflictException(await this.payments.trxIdMessage(read.trxId));
    }
    return { trxId: read.trxId, amount: read.amount, method: read.method };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreatePaymentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
      throw new BadRequestException(
        'Idempotency-Key header is required (8-100 letters, digits, - or _)',
      );
    }
    // Cash has no transaction ID; a stray one would block that TrxID for later.
    const input = {
      ...dto,
      trxId: dto.method === 'cash' ? undefined : dto.trxId,
    };
    const result = await this.payments.record(user, key, input);
    res.status(result.statusCode);
    return result.body;
  }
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

// Refunds and voids belong with collection: the batch's staff make them, for their own
// students only. The admin sees the payments and the audit trail.
@Roles('staff')
@Controller()
class PaymentCorrectionsController {
  constructor(
    private readonly corrections: PaymentCorrectionsService,
    private readonly redis: RedisService,
  ) {}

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
    return idempotent(this.redis, 'refund', user, key, { id, ...dto }, () =>
      this.corrections.refund(user, id, dto),
    );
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

@Module({
  imports: [DashboardModule],
  controllers: [PaymentsController, PaymentCorrectionsController],
  providers: [
    PaymentsService,
    PaymentCorrectionsService,
    LedgerWriter,
    ProofReader,
  ],
})
export class PaymentsModule {}
