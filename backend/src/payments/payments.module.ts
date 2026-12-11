import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Module,
  Post,
  Res,
  UnprocessableEntityException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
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

  // From a bKash/Nagad/bank receipt. UNIQUE in the table, so one transaction pays once.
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
      throw new ConflictException(
        `Transaction ${read.trxId} was already used for a payment`,
      );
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

@Module({
  imports: [DashboardModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, LedgerWriter, ProofReader],
})
export class PaymentsModule {}
