import { Module } from '@nestjs/common';
import { DashboardModule } from '../dashboard/dashboard.module';
import { PaymentCorrectionsService } from './corrections.service';
import { LedgerWriter } from './ledger.writer';
import {
  PaymentCorrectionsController,
  PaymentsController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { ProofReader } from './proof.reader';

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
