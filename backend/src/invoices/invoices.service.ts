import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { invoices, ledgerEntries, students } from '../db/schema';

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Creates one invoice per active student for the month, plus one `invoice` ledger row each.
   * Safe to run twice (button, cron, retry, two workers): UNIQUE (student_id, period) +
   * ON CONFLICT DO NOTHING means a second run inserts nothing, so it also writes no ledger rows.
   * One statement = atomic: invoices and their ledger rows appear together or not at all.
   * Used by POST /invoices/generate and by the worker's generate-invoices job.
   */
  async generateForPeriod(period: string): Promise<{ created: number }> {
    if (!/^\d{4}-\d{2}-01$/.test(period)) {
      throw new BadRequestException(
        'period must be the first day of a month, e.g. 2026-12-01',
      );
    }
    const result = await this.db.execute(sql`
      WITH new_invoices AS (
        INSERT INTO invoices (student_id, period, amount_due, due_date)
        SELECT s.id, ${period}::date, fp.amount, ${period}::date + (fp.due_day - 1)
        FROM students s
        JOIN fee_plans fp ON fp.id = s.fee_plan_id
        WHERE s.status = 'active'
        ON CONFLICT (student_id, period) WHERE fee_type = 'tuition' DO NOTHING
        RETURNING id, student_id, amount_due
      )
      INSERT INTO ledger_entries (student_id, invoice_id, type, amount, balance_after)
      SELECT student_id, id, 'invoice', amount_due, amount_due FROM new_invoices
    `);
    const created = result.rowCount ?? 0;
    this.logger.log(
      `generate invoices for ${period}: ${created} created (existing ones skipped)`,
    );
    return { created };
  }

  /** A one-off fee (admission, exam, transport, other) or an extra tuition invoice, with its ledger row. */
  async createOne(input: {
    studentId: string;
    feeType: 'tuition' | 'admission' | 'exam' | 'transport' | 'other';
    title?: string;
    amount: string;
    dueDate: string;
  }) {
    const period = `${input.dueDate.slice(0, 7)}-01`;
    try {
      return await this.db.transaction(async (tx) => {
        const [inv] = await tx
          .insert(invoices)
          .values({
            studentId: input.studentId,
            period,
            feeType: input.feeType,
            title: input.title?.trim() || null,
            amountDue: input.amount,
            dueDate: input.dueDate,
          })
          .returning();
        await tx.insert(ledgerEntries).values({
          studentId: input.studentId,
          invoiceId: inv.id,
          type: 'invoice',
          amount: inv.amountDue,
          balanceAfter: inv.amountDue,
        });
        this.logger.log(
          `invoice ${inv.id}: ${input.feeType} ${input.amount} BDT for student ${input.studentId}`,
        );
        return inv;
      });
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if (e.code === '23505' || e.cause?.code === '23505') {
        throw new ConflictException(
          'This student already has a tuition invoice for that month',
        );
      }
      throw err;
    }
  }

  /** Invoices of one student, scoped to the user's batch (empty list if not theirs). */
  listForStudent(batch: string | null, studentId: string) {
    return this.db
      .select({
        id: invoices.id,
        period: invoices.period,
        feeType: invoices.feeType,
        title: invoices.title,
        amountDue: invoices.amountDue,
        lateFee: invoices.lateFee,
        amountPaid: invoices.amountPaid,
        status: invoices.status,
        dueDate: invoices.dueDate,
      })
      .from(invoices)
      .innerJoin(students, eq(students.id, invoices.studentId))
      .where(
        and(
          eq(invoices.studentId, studentId),
          batch === null ? undefined : eq(students.batch, batch),
        ),
      )
      .orderBy(desc(invoices.period));
  }

  ledgerForStudent(batch: string | null, studentId: string) {
    return this.db
      .select({
        id: ledgerEntries.id,
        invoiceId: ledgerEntries.invoiceId,
        period: invoices.period,
        feeType: invoices.feeType,
        type: ledgerEntries.type,
        amount: ledgerEntries.amount,
        balanceAfter: ledgerEntries.balanceAfter,
        createdAt: ledgerEntries.createdAt,
      })
      .from(ledgerEntries)
      .innerJoin(invoices, eq(invoices.id, ledgerEntries.invoiceId))
      .innerJoin(students, eq(students.id, ledgerEntries.studentId))
      .where(
        and(
          eq(ledgerEntries.studentId, studentId),
          batch === null ? undefined : eq(students.batch, batch),
        ),
      )
      .orderBy(asc(ledgerEntries.createdAt), asc(ledgerEntries.id));
  }
}
