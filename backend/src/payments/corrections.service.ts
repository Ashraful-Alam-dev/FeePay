import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { actorName, AuditService, bdt } from '../audit/audit.service';
import { batchScope, type AuthUser } from '../auth/auth.types';
import { dhakaToday } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { DashboardService } from '../dashboard/dashboard.service';
import { invoices, payments, refunds } from '../db/schema';
import { money, toMoneyString } from '../money/money';
import { idempotent } from '../common/idempotency';
import { RedisService } from '../redis/redis.service';
import { LedgerWriter, type Tx } from './ledger.writer';
import Decimal from 'decimal.js';

type Method = 'cash' | 'bkash' | 'nagad' | 'bank';

type Locked = {
  payment_id: string;
  amount: string;
  method: Method;
  trx_id: string | null;
  voided_at: string | null;
  refunded: string;
  invoice_id: string;
  student_id: string;
  batch: string;
  student_code: string;
  name: string;
  amount_due: string;
  late_fee: string;
  amount_paid: string;
  status: 'unpaid' | 'partial' | 'paid' | 'overdue';
  due_date: string;
};

/**
 * Corrections to payments, made by the batch's staff (fees and collection are theirs). Nothing is deleted or edited in place:
 *  - refund: money handed back. The invoice owes that much again; a refund row and a
 *    ledger row record it.
 *  - void: a payment entered by mistake. It stays in the table marked voided, the
 *    invoice goes back, and staff enter the right one. Its TrxID is freed for that.
 * Both run in one transaction with the invoice row locked, and are audited with
 * before/after values.
 */
@Injectable()
export class PaymentCorrectionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: LedgerWriter,
    private readonly dashboard: DashboardService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  /** Payments of one student with what was refunded, for the student page. */
  /** `batch` null = every batch (admin); staff only see their own students. */
  async forStudent(studentId: string, batch: string | null = null) {
    const { rows } = await this.db.execute<{
      id: string;
      invoice_id: string;
      period: string;
      fee_type: string;
      amount: string;
      extra_amount: string;
      method: Method;
      trx_id: string | null;
      recorded_by: string;
      created_at: string;
      voided_at: string | null;
      void_reason: string | null;
      refunded: string;
    }>(sql`
      SELECT p.id, p.invoice_id, to_char(i.period, 'YYYY-MM-DD') AS period, i.fee_type::text AS fee_type,
        p.amount, p.extra_amount, p.method, p.trx_id, u.email AS recorded_by, p.created_at,
        p.voided_at, p.void_reason,
        coalesce((SELECT sum(r.amount) FROM refunds r WHERE r.payment_id = p.id), 0)::numeric(12,2)::text AS refunded
      FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN users u ON u.id = p.recorded_by
        JOIN students s ON s.id = i.student_id
      WHERE i.student_id = ${studentId} AND (${batch}::text IS NULL OR s.batch = ${batch})
      ORDER BY p.created_at DESC
    `);
    return rows.map((r) => ({
      id: r.id,
      invoiceId: r.invoice_id,
      period: r.period,
      feeType: r.fee_type,
      amount: r.amount,
      extraAmount: r.extra_amount,
      method: r.method,
      trxId: r.trx_id,
      recordedBy: r.recorded_by,
      createdAt: r.created_at,
      voidedAt: r.voided_at,
      voidReason: r.void_reason,
      refunded: r.refunded,
    }));
  }

  /** A refund once per Idempotency-Key: a double click or a retry never refunds twice. */
  refundOnce(
    user: AuthUser,
    paymentId: string,
    input: { amount: string; method: Method; reason: string },
    key: string | undefined,
  ) {
    return idempotent(
      this.redis,
      'refund',
      user,
      key,
      { id: paymentId, ...input },
      () => this.refund(user, paymentId, input),
    );
  }

  /**
   * Money handed back. Amounts are exact decimals: at most what is left of the payment
   * (paid − earlier refunds), never below 0.01, and the invoice's paid amount drops by
   * exactly the refund. The same rule is enforced again by a database trigger.
   */
  async refund(
    user: AuthUser,
    paymentId: string,
    input: { amount: string; method: Method; reason: string },
  ) {
    const amount = money(input.amount);
    if (amount.lte(0))
      throw new BadRequestException('Refund must be more than 0');
    if (amount.decimalPlaces() > 2)
      throw new BadRequestException('Refund can have at most 2 decimal places');
    const out = await this.db.transaction(async (tx) => {
      const p = await this.lock(tx, paymentId, batchScope(user));
      if (p.voided_at)
        throw new ConflictException(
          'This payment was voided; there is nothing to refund',
        );
      const refundable = money(p.amount).minus(money(p.refunded));
      if (refundable.lte(0))
        throw new ConflictException(
          'This payment has already been refunded in full',
        );
      if (amount.gt(refundable))
        throw new BadRequestException(
          `At most ${bdt(toMoneyString(refundable))} of this payment can be refunded`,
        );
      // The invoice can never show less than 0 paid (it holds this payment, so it cannot).
      if (amount.gt(money(p.amount_paid)))
        throw new ConflictException(
          'The invoice shows less paid than this refund; refresh and try again',
        );
      const [refund] = await tx
        .insert(refunds)
        .values({
          paymentId,
          amount: toMoneyString(amount),
          method: input.method,
          reason: input.reason.trim(),
          createdBy: user.id,
        })
        .returning();
      const after = await this.takeBack(tx, p, amount, 'refund');
      await this.audit.record(
        {
          actor: user,
          action: 'payment.refunded',
          targetId: paymentId,
          entity: 'payment',
          before: {
            refunded: p.refunded,
            invoicePaid: p.amount_paid,
            invoiceStatus: p.status,
          },
          after: {
            refunded: toMoneyString(money(p.refunded).plus(amount)),
            invoicePaid: after.paid,
            invoiceStatus: after.status,
          },
          message: `Refund of ${bdt(toMoneyString(amount))} (${input.method}) to ${p.student_code} (${p.name}) by ${actorName(user)}: ${input.reason.trim()}. ${bdt(after.remaining)} is due again on that invoice.`,
        },
        tx,
      );
      return { refund, invoice: after, batch: p.batch };
    });
    await this.dashboard.invalidate(out.batch);
    return { refund: out.refund, invoice: out.invoice };
  }

  async void(user: AuthUser, paymentId: string, reason: string) {
    const out = await this.db.transaction(async (tx) => {
      const p = await this.lock(tx, paymentId, batchScope(user));
      if (p.voided_at)
        throw new ConflictException('This payment is already voided');
      if (money(p.refunded).gt(0))
        throw new ConflictException(
          'Part of this payment was refunded; refund the rest instead of voiding it',
        );
      await tx
        .update(payments)
        .set({
          voidedAt: new Date(),
          voidedBy: user.id,
          voidReason: reason.trim(),
          trxId: null,
        })
        .where(eq(payments.id, paymentId));
      const after = await this.takeBack(tx, p, money(p.amount), 'void');
      await this.audit.record(
        {
          actor: user,
          action: 'payment.voided',
          targetId: paymentId,
          entity: 'payment',
          before: {
            amount: p.amount,
            method: p.method,
            trxId: p.trx_id,
            voided: false,
            invoicePaid: p.amount_paid,
            invoiceStatus: p.status,
          },
          after: {
            voided: true,
            trxId: null,
            invoicePaid: after.paid,
            invoiceStatus: after.status,
          },
          message: `Payment of ${bdt(p.amount)} (${p.method}${p.trx_id ? `, TrxID ${p.trx_id}` : ''}) for ${p.student_code} (${p.name}) voided by ${actorName(user)}: ${reason.trim()}.${p.trx_id ? ' The TrxID can be used again.' : ''}`,
        },
        tx,
      );
      return { invoice: after, batch: p.batch };
    });
    await this.dashboard.invalidate(out.batch);
    return out.invoice;
  }

  /** `batch` null = any batch; staff only reach payments of their own students (404 otherwise). */
  private async lock(
    tx: Tx,
    paymentId: string,
    batch: string | null,
  ): Promise<Locked> {
    const { rows } = await tx.execute<Locked>(sql`
      SELECT p.id AS payment_id, p.amount, p.method, p.trx_id, p.voided_at,
        coalesce((SELECT sum(r.amount) FROM refunds r WHERE r.payment_id = p.id), 0)::numeric(12,2)::text AS refunded,
        i.id AS invoice_id, i.student_id, s.batch, s.student_code, s.name, i.amount_due, i.late_fee,
        i.amount_paid, i.status, to_char(i.due_date, 'YYYY-MM-DD') AS due_date
      FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN students s ON s.id = i.student_id
      WHERE p.id = ${paymentId} AND (${batch}::text IS NULL OR s.batch = ${batch})
      FOR UPDATE OF p, i
    `);
    if (!rows[0]) throw new NotFoundException('Payment not found');
    return rows[0];
  }

  /** Lowers the invoice's paid amount and writes the ledger row (+ = owed again). */
  private async takeBack(
    tx: Tx,
    p: Locked,
    amount: Decimal,
    type: 'refund' | 'void',
  ) {
    const paid = money(p.amount_paid).minus(amount);
    const remaining = money(p.amount_due).plus(money(p.late_fee)).minus(paid);
    const status = remaining.isZero()
      ? 'paid'
      : p.due_date < dhakaToday()
        ? 'overdue'
        : paid.isZero()
          ? 'unpaid'
          : 'partial';
    await tx
      .update(invoices)
      .set({ amountPaid: toMoneyString(paid), status })
      .where(eq(invoices.id, p.invoice_id));
    await this.ledger.write(tx, {
      studentId: p.student_id,
      invoiceId: p.invoice_id,
      paymentId: p.payment_id,
      type,
      amount: toMoneyString(amount),
      balanceAfter: toMoneyString(remaining),
    });
    return {
      id: p.invoice_id,
      paid: toMoneyString(paid),
      remaining: toMoneyString(remaining),
      status,
    };
  }
}
