import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Headers,
  Module,
  Post,
  Res,
  UnprocessableEntityException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsUUID, Matches } from 'class-validator';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/auth.types';
import { DashboardModule } from '../dashboard/dashboard.module';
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
}

class ProofPaymentDto {
  @IsUUID()
  invoiceId: string;
}

@Controller('payments')
class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly proofs: ProofReader,
  ) {}

  /**
   * Pay from a screenshot: OCR reads TrxID, amount and method, and the payment is
   * recorded at once (no manual approval, D-024). The TrxID is the idempotency key and
   * is UNIQUE in the database, so one transaction can only ever pay once.
   */
  @Post('from-proof')
  @UseInterceptors(
    FileInterceptor('proof', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  async fromProof(
    @CurrentUser() user: AuthUser,
    @Body() dto: ProofPaymentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!file || !/^image\/(png|jpe?g|webp)$/.test(file.mimetype)) {
      throw new BadRequestException('Upload a PNG, JPG or WEBP screenshot');
    }
    const read = await this.proofs.read(file.buffer);
    if (!read.trxId || !read.amount) {
      throw new UnprocessableEntityException(
        `Could not find ${!read.trxId ? 'a transaction ID' : 'an amount'} in the screenshot`,
      );
    }
    if (await this.payments.trxIdUsed(read.trxId)) {
      throw new ConflictException(
        `Transaction ${read.trxId} was already used for a payment`,
      );
    }
    const result = await this.payments.record(user, `trx_${read.trxId}`, {
      invoiceId: dto.invoiceId,
      amount: read.amount,
      method: read.method,
      trxId: read.trxId,
    });
    res.status(result.statusCode);
    return {
      ...(result.body as object),
      extracted: {
        trxId: read.trxId,
        amount: read.amount,
        method: read.method,
      },
    };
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
    const result = await this.payments.record(user, key, dto);
    res.status(result.statusCode);
    return result.body;
  }
}

@Module({
  imports: [DashboardModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, LedgerWriter, ProofReader],
})
export class PaymentsModule {}
