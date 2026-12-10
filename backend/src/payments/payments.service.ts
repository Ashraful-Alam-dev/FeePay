import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { batchScope } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { idempotencyKeys, invoices, payments } from '../db/schema';
import { DashboardService } from '../dashboard/dashboard.service';
import { money, toMoneyString } from '../money/money';
import { LedgerWriter } from './ledger.writer';

export interface PaymentInput {
  invoiceId: string;
  amount: string;
  method: 'cash' | 'bkash' | 'nagad' | 'bank';
  trxId?: string;
}

export interface StoredResponse {
  statusCode: number;
  body: unknown;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: LedgerWriter,
    private readonly dashboard: DashboardService,
  ) {}

  /** True when a payment with this transaction ID exists (the UNIQUE index still guards races). */
  async trxIdUsed(trxId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.trxId, trxId))
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Records a payment exactly once per Idempotency-Key.
   *
   * 1. Claim the key (INSERT ... ON CONFLICT DO NOTHING). Only one request can win.
   *    - Key already done      → return the stored response (a retry gets the same answer).
   *    - Key still in progress → 409 (a double-click while the first is running).
   *    - Same key, other body  → 422 (a client bug; never guess which one is right).
   * 2. One transaction: lock the invoice row, check the balance, insert payment,
   *    update invoice, insert ledger row, mark the key done. All or nothing.
   * 3. After COMMIT: delete the dashboard cache.
   */
  async record(
    user: AuthUser,
    key: string,
    input: PaymentInput,
  ): Promise<StoredResponse> {
    const amount = money(input.amount);
    if (amount.lte(0))
      throw new BadRequestException('Amount must be greater than 0');
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          invoiceId: input.invoiceId,
          amount: toMoneyString(amount),
          method: input.method,
          trxId: input.trxId ?? null,
        }),
      )
      .digest('hex');

    const claimed = await this.db
      .insert(idempotencyKeys)
      .values({ userId: user.id, key, requestHash })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (claimed.length === 0) {
      const [existing] = await this.db
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.userId, user.id),
            eq(idempotencyKeys.key, key),
          ),
        );
      if (existing.requestHash !== requestHash) {
        throw new UnprocessableEntityException(
          'This Idempotency-Key was used with a different request',
        );
      }
      if (existing.status === 'done') {
        this.logger.log(
          `payment key ${key}: already done, returning stored response`,
        );
        return existing.response as StoredResponse;
      }
      throw new ConflictException(
        'A request with this Idempotency-Key is still in progress',
      );
    }

    try {
      const { response, batch } = await this.db.transaction(async (tx) => {
        // Row lock: a second payment on this invoice waits here until we commit,
        // then reads the NEW amount_paid. Without it, both read the old balance.
        const scope = batchScope(user);
        const { rows } = await tx.execute<{
          id: string;
          student_id: string;
          batch: string;
          amount_due: string;
          late_fee: string;
          amount_paid: string;
          status: 'unpaid' | 'partial' | 'paid' | 'overdue';
        }>(sql`
          SELECT i.id, i.student_id, s.batch, i.amount_due, i.late_fee, i.amount_paid, i.status
          FROM invoices i JOIN students s ON s.id = i.student_id
          WHERE i.id = ${input.invoiceId}
            AND (${scope}::text IS NULL OR s.batch = ${scope})
          FOR UPDATE OF i
        `);
        const inv = rows[0];
        if (!inv) throw new NotFoundException('Invoice not found');
        if (inv.status === 'paid')
          throw new BadRequestException('Invoice is already paid');

        const remaining = money(inv.amount_due)
          .plus(money(inv.late_fee))
          .minus(money(inv.amount_paid));
        if (amount.gt(remaining)) {
          throw new BadRequestException(
            `Amount exceeds the remaining balance (${toMoneyString(remaining)})`,
          );
        }
        const newPaid = money(inv.amount_paid).plus(amount);
        const newRemaining = remaining.minus(amount);
        // Overdue stays overdue until fully paid; otherwise the nightly job would add the fee again.
        const newStatus = newRemaining.isZero()
          ? 'paid'
          : inv.status === 'overdue'
            ? 'overdue'
            : 'partial';

        const [payment] = await tx
          .insert(payments)
          .values({
            invoiceId: inv.id,
            amount: toMoneyString(amount),
            method: input.method,
            idempotencyKey: key,
            trxId: input.trxId ?? null,
            recordedBy: user.id,
          })
          .returning();
        await tx
          .update(invoices)
          .set({ amountPaid: toMoneyString(newPaid), status: newStatus })
          .where(eq(invoices.id, inv.id));
        await this.ledger.write(tx, {
          studentId: inv.student_id,
          invoiceId: inv.id,
          paymentId: payment.id,
          type: 'payment',
          amount: toMoneyString(amount.negated()),
          balanceAfter: toMoneyString(newRemaining),
        });

        const response: StoredResponse = {
          statusCode: 201,
          body: {
            payment: {
              id: payment.id,
              amount: payment.amount,
              method: payment.method,
              createdAt: payment.createdAt,
            },
            invoice: {
              id: inv.id,
              amountPaid: toMoneyString(newPaid),
              remaining: toMoneyString(newRemaining),
              status: newStatus,
            },
          },
        };
        await tx
          .update(idempotencyKeys)
          .set({ status: 'done', response })
          .where(
            and(
              eq(idempotencyKeys.userId, user.id),
              eq(idempotencyKeys.key, key),
            ),
          );
        return { response, batch: inv.batch };
      });

      this.logger.log(
        `payment ${input.amount} BDT on invoice ${input.invoiceId}: committed`,
      );
      await this.dashboard.invalidate(batch); // after COMMIT, never before
      return response;
    } catch (err) {
      // Nothing was written; free the key so the client may retry with it.
      await this.db
        .delete(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.userId, user.id),
            eq(idempotencyKeys.key, key),
          ),
        );
      this.logger.warn(
        `payment on invoice ${input.invoiceId} failed: ${(err as Error).message}`,
      );
      if (isTrxIdTaken(err)) {
        throw new ConflictException(
          `Transaction ${input.trxId} was already used for a payment`,
        );
      }
      throw err;
    }
  }
}

function isTrxIdTaken(err: unknown): boolean {
  for (
    let e = err as
      { code?: string; constraint?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (e.code === '23505' && e.constraint?.includes('trx_id')) return true;
  }
  return false;
}
