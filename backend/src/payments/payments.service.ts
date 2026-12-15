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
import { actorName, AuditService, bdt } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { batchScope } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { invoices, payments } from '../db/schema';
import { DashboardService } from '../dashboard/dashboard.service';
import { money, toMoneyString } from '../money/money';
import { RedisService } from '../redis/redis.service';
import { LedgerWriter } from './ledger.writer';
import { ProofReader } from './proof.reader';

const METHOD_NAMES = {
  cash: 'cash',
  bkash: 'bKash',
  nagad: 'Nagad',
  bank: 'bank',
} as const;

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
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly proofs: ProofReader,
  ) {}

  /**
   * Reads a payment screenshot and returns what it found (amount, method, TrxID) so the
   * form can fill itself in. Nothing is recorded here: staff check the values and submit
   * the payment themselves (D-026).
   */
  async readProof(file: { buffer: Buffer; mimetype: string } | undefined) {
    if (!file || !/^image\/(png|jpe?g|webp)$/.test(file.mimetype))
      throw new BadRequestException('Upload a PNG, JPG or WEBP screenshot');
    const read = await this.proofs.read(file.buffer);
    if (!read.trxId && !read.amount)
      throw new UnprocessableEntityException(
        'Could not read an amount or a transaction ID from the screenshot. Enter them by hand.',
      );
    if (read.trxId && (await this.trxIdUsed(read.trxId)))
      throw new ConflictException(await this.trxIdMessage(read.trxId));
    return { trxId: read.trxId, amount: read.amount, method: read.method };
  }

  /** True when a payment with this transaction ID exists (the UNIQUE index still guards races).
   *  One TrxID = one screenshot = one due, across every student (D-031). */
  async trxIdUsed(trxId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.trxId, trxId))
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Records a payment once per Idempotency-Key (D-033: keys live in Redis for 24 h).
   * 1. Claim the key with SET NX, so only one request wins. A finished key returns the
   *    stored response, one still running gets 409, the same key with another body 422.
   *    If the worker died after COMMIT, the payment row itself (idempotency_key is
   *    UNIQUE) answers instead.
   * 2. In one transaction: lock the invoice row, check the balance, write the payment,
   *    invoice and ledger rows.
   * 3. Store the response and clear the caches only after COMMIT.
   *
   * One screenshot (TrxID) pays one due (D-031): if the transfer is larger than what is
   * left on the invoice, the invoice is paid in full and the difference is saved as
   * `extra_amount`, for the staff member to hand back to the guardian.
   */
  async record(
    user: AuthUser,
    rawKey: string | undefined,
    raw: PaymentInput,
  ): Promise<StoredResponse> {
    if (!rawKey || !/^[A-Za-z0-9_-]{8,100}$/.test(rawKey))
      throw new BadRequestException(
        'Idempotency-Key header is required (8-100 letters, digits, - or _)',
      );
    const key = rawKey;
    // Cash has no transaction ID; a stray one would block that TrxID for later.
    const input = {
      ...raw,
      trxId: raw.method === 'cash' ? undefined : raw.trxId,
    };
    const amount = money(input.amount);
    if (amount.lte(0))
      throw new BadRequestException('Amount must be greater than 0');
    const fingerprint = {
      invoiceId: input.invoiceId,
      amount: toMoneyString(amount),
      method: input.method,
      trxId: input.trxId ?? null,
    };

    const claim = await this.redis.idemClaim(
      'payment',
      user.id,
      key,
      fingerprint,
    );
    if (claim.state === 'mismatch')
      throw new UnprocessableEntityException(
        'This Idempotency-Key was used with a different request',
      );
    if (claim.state === 'done') {
      this.logger.log(
        `payment key ${key}: already done, returning stored response`,
      );
      return claim.response;
    }
    if (claim.state === 'busy') {
      const stored = await this.responseFromRow(user.id, key);
      if (stored) return stored;
      throw new ConflictException(
        'A request with this Idempotency-Key is still in progress',
      );
    }

    try {
      const { response, batch } = await this.db.transaction(async (tx) => {
        // Row lock: a second payment on this invoice waits here until we commit,
        // then reads the new amount_paid. Without it, both read the old balance.
        const scope = batchScope(user);
        const { rows } = await tx.execute<{
          id: string;
          student_id: string;
          batch: string;
          student_code: string;
          name: string;
          amount_due: string;
          late_fee: string;
          amount_paid: string;
          status: 'unpaid' | 'partial' | 'paid' | 'overdue';
        }>(sql`
          SELECT i.id, i.student_id, s.batch, s.student_code, s.name, i.amount_due, i.late_fee, i.amount_paid, i.status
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
        // A transfer with a TrxID can't be split: it settles this due and the rest is
        // refunded. Cash is counted at the desk, so taking too much is just refused.
        let applied = amount;
        let extra = money('0');
        if (amount.gt(remaining)) {
          if (!input.trxId) {
            throw new BadRequestException(
              `Amount exceeds the remaining balance (${toMoneyString(remaining)})`,
            );
          }
          applied = remaining;
          extra = amount.minus(remaining);
        }
        const newPaid = money(inv.amount_paid).plus(applied);
        const newRemaining = remaining.minus(applied);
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
            amount: toMoneyString(applied),
            extraAmount: toMoneyString(extra),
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
          amount: toMoneyString(applied.negated()),
          balanceAfter: toMoneyString(newRemaining),
        });

        const response = paymentResponse(
          payment,
          {
            id: inv.id,
            amountPaid: toMoneyString(newPaid),
            remaining: toMoneyString(newRemaining),
            status: newStatus,
          },
          actorName(user),
        );
        const how = `${METHOD_NAMES[input.method]}${input.trxId ? `, TrxID ${input.trxId}` : ''}`;
        await this.audit.record(
          {
            actor: user,
            action: 'payment.recorded',
            targetId: payment.id,
            entity: 'payment',
            after: {
              amount: payment.amount,
              extraAmount: payment.extraAmount,
              method: payment.method,
              trxId: payment.trxId,
            },
            message: `Payment of ${bdt(payment.amount)} (${how}) recorded for ${inv.student_code} (${inv.name}) by ${actorName(user)}. ${
              newRemaining.isZero()
                ? 'Invoice is now fully paid.'
                : `${bdt(toMoneyString(newRemaining))} still due.`
            }${extra.gt(0) ? ` The transfer was ${bdt(toMoneyString(amount))}: refund the extra ${bdt(toMoneyString(extra))} to the guardian.` : ''}`,
          },
          tx,
        );
        return { response, batch: inv.batch };
      });

      this.logger.log(
        `payment ${input.amount} BDT on invoice ${input.invoiceId}: committed`,
      );
      await this.redis.idemDone('payment', user.id, key, fingerprint, response);
      await this.dashboard.invalidate(batch); // after COMMIT, never before
      return response;
    } catch (err) {
      // Nothing was written; free the key so the client may retry with it.
      await this.redis.idemAbort('payment', user.id, key);
      this.logger.warn(
        `payment on invoice ${input.invoiceId} failed: ${(err as Error).message}`,
      );
      if (isTrxIdTaken(err)) {
        throw new ConflictException(await this.trxIdMessage(input.trxId!));
      }
      throw err;
    }
  }

  /** "Transaction X already paid INV for STU (Name) on 3 Dec." */
  async trxIdMessage(trxId: string): Promise<string> {
    const { rows } = await this.db.execute<{
      student_code: string;
      name: string;
      created_at: Date;
    }>(sql`
      SELECT s.student_code, s.name, p.created_at
      FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN students s ON s.id = i.student_id
      WHERE p.trx_id = ${trxId}
    `);
    const r = rows[0];
    if (!r) return `Transaction ${trxId} was already used for a payment`;
    const day = new Date(r.created_at).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'Asia/Dhaka',
    });
    return `Transaction ${trxId} was already used: it paid ${r.student_code} (${r.name}) on ${day}. One screenshot pays one due.`;
  }

  /** Rebuilds the response from a committed payment (Redis lost the "done" marker). */
  private async responseFromRow(
    userId: string,
    key: string,
  ): Promise<StoredResponse | null> {
    const [p] = await this.db
      .select()
      .from(payments)
      .where(
        and(eq(payments.idempotencyKey, key), eq(payments.recordedBy, userId)),
      );
    if (!p) return null;
    const [inv] = await this.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, p.invoiceId));
    const remaining = money(inv.amountDue)
      .plus(money(inv.lateFee))
      .minus(money(inv.amountPaid));
    return paymentResponse(
      p,
      {
        id: inv.id,
        amountPaid: inv.amountPaid,
        remaining: toMoneyString(remaining),
        status: inv.status,
      },
      null,
    );
  }
}

function paymentResponse(
  payment: typeof payments.$inferSelect,
  invoice: {
    id: string;
    amountPaid: string;
    remaining: string;
    status: string;
  },
  by: string | null,
): StoredResponse {
  const extra = money(payment.extraAmount);
  return {
    statusCode: 201,
    body: {
      payment: {
        id: payment.id,
        amount: payment.amount,
        extraAmount: payment.extraAmount,
        method: payment.method,
        trxId: payment.trxId,
        createdAt: payment.createdAt,
      },
      invoice,
      // Shown to staff as is: "Refund extra 10.00 BDT to the guardian (Staff A)".
      refundNote: extra.gt(0)
        ? `Refund extra ${bdt(payment.extraAmount)} to the guardian${by ? ` (${by})` : ''}.`
        : null,
    },
  };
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
