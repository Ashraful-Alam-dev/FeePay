import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { dhakaToday } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { renderStatementPdf } from './statement.pdf';

const MAX_DAYS = 366 * 3;

/**
 * The summary report's numbers for a date range (Dhaka dates, both ends included).
 * Two bases, as on the dashboard:
 * - "Billed" figures use invoices whose due date falls in the range.
 * - "Cash received" is net fee cash in the range (on any invoice): payments in, minus
 *   refunds handed back; voided payments never count (the fee_cash view).
 * Outstanding and overdue are as of now for the invoices billed in the range.
 */
export interface StatementData {
  from: string;
  to: string;
  generatedAt: string;
  summary: {
    activeStudents: number;
    invoices: number;
    billed: string;
    paidOnBilled: string;
    rate: string | null;
    outstanding: string;
    overdueInvoices: number;
    lateFees: string;
    payments: number;
    refunds: number;
    refunded: string;
    cashReceived: string; // net: payments − refunds
  };
  months: {
    month: string;
    billed: string;
    paidOnBilled: string;
    rate: string | null;
    cashReceived: string;
  }[];
  batches: {
    batch: string;
    activeStudents: number;
    billed: string;
    paidOnBilled: string;
    rate: string | null;
    outstanding: string;
    overdueInvoices: number;
  }[];
  methods: { method: string; payments: number; amount: string }[];
  statuses: { status: string; invoices: number; amount: string }[];
  feeTypes: {
    feeType: string;
    invoices: number;
    billed: string;
    paid: string;
    outstanding: string;
  }[];
}

// Payment and ledger times are timestamptz: compare their Dhaka calendar date.
const dhakaDay = (col: string) =>
  sql.raw(`(${col} AT TIME ZONE 'Asia/Dhaka')::date`);

@Injectable()
export class StatementService {
  private readonly logger = new Logger(StatementService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /**
   * The fee statement PDF for a Dhaka date range (both ends included). Checks the range,
   * builds the numbers, renders the PDF and records the download in the audit log.
   */
  async pdf(
    user: AuthUser,
    from: string,
    to: string,
    ip?: string,
  ): Promise<Buffer> {
    checkRange(from, to);
    const file = await renderStatementPdf(await this.build(from, to));
    await this.audit.record({
      actor: user,
      action: 'report.download',
      ip,
      message: `Admin downloaded the summary report for ${from} to ${to}`,
    });
    return file;
  }

  async build(from: string, to: string): Promise<StatementData> {
    const billedIn = sql`i.due_date BETWEEN ${from}::date AND ${to}::date`;
    const paidIn = sql`${dhakaDay('c.at')} BETWEEN ${from}::date AND ${to}::date`;

    const [summary, months, batches, methods, statuses, feeTypes] =
      await Promise.all([
        this.db.execute<{
          active_students: number;
          invoices: number;
          billed: string;
          paid_on_billed: string;
          outstanding: string;
          overdue: number;
          late_fees: string;
          payments: number;
          refunds: number;
          refunded: string;
          cash: string;
        }>(sql`
          SELECT
            (SELECT count(*)::int FROM students WHERE status = 'active') AS active_students,
            b.invoices, b.billed, b.paid_on_billed, b.outstanding, b.overdue,
            (SELECT coalesce(sum(l.amount), 0)::numeric(12,2)::text FROM ledger_entries l
               WHERE l.type = 'late_fee'
                 AND ${dhakaDay('l.created_at')} BETWEEN ${from}::date AND ${to}::date) AS late_fees,
            c.payments, c.refunds, c.refunded, c.cash
          FROM (
            SELECT count(*)::int AS invoices,
              coalesce(sum(i.amount_due + i.late_fee), 0)::numeric(12,2)::text AS billed,
              coalesce(sum(i.amount_paid), 0)::numeric(12,2)::text AS paid_on_billed,
              coalesce(sum(i.amount_due + i.late_fee - i.amount_paid), 0)::numeric(12,2)::text AS outstanding,
              (count(*) FILTER (WHERE i.status = 'overdue'))::int AS overdue
            FROM invoices i WHERE ${billedIn}
          ) b,
          (
            SELECT (count(*) FILTER (WHERE c.kind = 'payment'))::int AS payments,
              (count(*) FILTER (WHERE c.kind = 'refund'))::int AS refunds,
              coalesce(-sum(c.amount) FILTER (WHERE c.kind = 'refund'), 0)::numeric(12,2)::text AS refunded,
              coalesce(sum(c.amount), 0)::numeric(12,2)::text AS cash
            FROM fee_cash c WHERE ${paidIn}
          ) c
        `),
        this.db.execute<{
          month: string;
          billed: string;
          paid_on_billed: string;
          cash: string;
        }>(sql`
          WITH m AS (
            SELECT generate_series(date_trunc('month', ${from}::date), ${to}::date, interval '1 month')::date AS month
          )
          SELECT to_char(m.month, 'YYYY-MM-DD') AS month,
            (SELECT coalesce(sum(i.amount_due + i.late_fee), 0)::numeric(12,2)::text FROM invoices i
               WHERE ${billedIn} AND date_trunc('month', i.due_date)::date = m.month) AS billed,
            (SELECT coalesce(sum(i.amount_paid), 0)::numeric(12,2)::text FROM invoices i
               WHERE ${billedIn} AND date_trunc('month', i.due_date)::date = m.month) AS paid_on_billed,
            (SELECT coalesce(sum(c.amount), 0)::numeric(12,2)::text FROM fee_cash c
               WHERE ${paidIn} AND date_trunc('month', ${dhakaDay('c.at')})::date = m.month) AS cash
          FROM m ORDER BY m.month
        `),
        this.db.execute<{
          batch: string;
          active_students: number;
          billed: string;
          paid_on_billed: string;
          outstanding: string;
          overdue: number;
        }>(sql`
          SELECT s.batch,
            (count(DISTINCT s.id) FILTER (WHERE s.status = 'active'))::int AS active_students,
            coalesce(sum(i.amount_due + i.late_fee), 0)::numeric(12,2)::text AS billed,
            coalesce(sum(i.amount_paid), 0)::numeric(12,2)::text AS paid_on_billed,
            coalesce(sum(i.amount_due + i.late_fee - i.amount_paid), 0)::numeric(12,2)::text AS outstanding,
            (count(i.id) FILTER (WHERE i.status = 'overdue'))::int AS overdue
          FROM students s LEFT JOIN invoices i ON i.student_id = s.id AND ${billedIn}
          GROUP BY s.batch ORDER BY s.batch
        `),
        this.db.execute<{ method: string; payments: number; amount: string }>(
          sql`
          SELECT c.method::text AS method,
            (count(*) FILTER (WHERE c.kind = 'payment'))::int AS payments,
            sum(c.amount)::numeric(12,2)::text AS amount
          FROM fee_cash c WHERE ${paidIn}
          GROUP BY c.method ORDER BY sum(c.amount) DESC
        `,
        ),
        this.db.execute<{ status: string; invoices: number; amount: string }>(
          sql`
          SELECT i.status::text AS status, count(*)::int AS invoices,
            sum(i.amount_due + i.late_fee)::numeric(12,2)::text AS amount
          FROM invoices i WHERE ${billedIn}
          GROUP BY i.status
          ORDER BY array_position(ARRAY['paid','partial','unpaid','overdue'], i.status::text)
        `,
        ),
        this.db.execute<{
          fee_type: string;
          invoices: number;
          billed: string;
          paid: string;
          outstanding: string;
        }>(sql`
          SELECT i.fee_type::text AS fee_type, count(*)::int AS invoices,
            sum(i.amount_due + i.late_fee)::numeric(12,2)::text AS billed,
            sum(i.amount_paid)::numeric(12,2)::text AS paid,
            sum(i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2)::text AS outstanding
          FROM invoices i WHERE ${billedIn}
          GROUP BY i.fee_type ORDER BY sum(i.amount_due + i.late_fee) DESC
        `),
      ]);

    const s = summary.rows[0];
    this.logger.log(
      `report ${from}..${to}: ${s.invoices} invoices, ${s.payments} payments`,
    );
    return {
      from,
      to,
      generatedAt: new Date().toISOString(),
      summary: {
        activeStudents: s.active_students,
        invoices: s.invoices,
        billed: s.billed,
        paidOnBilled: s.paid_on_billed,
        rate: rate(s.paid_on_billed, s.billed),
        outstanding: s.outstanding,
        overdueInvoices: s.overdue,
        lateFees: s.late_fees,
        payments: s.payments,
        refunds: s.refunds,
        refunded: s.refunded,
        cashReceived: s.cash,
      },
      months: months.rows.map((m) => ({
        month: m.month,
        billed: m.billed,
        paidOnBilled: m.paid_on_billed,
        rate: rate(m.paid_on_billed, m.billed),
        cashReceived: m.cash,
      })),
      batches: batches.rows.map((b) => ({
        batch: b.batch,
        activeStudents: b.active_students,
        billed: b.billed,
        paidOnBilled: b.paid_on_billed,
        rate: rate(b.paid_on_billed, b.billed),
        outstanding: b.outstanding,
        overdueInvoices: b.overdue,
      })),
      methods: methods.rows,
      statuses: statuses.rows,
      feeTypes: feeTypes.rows.map((f) => ({
        feeType: f.fee_type,
        invoices: f.invoices,
        billed: f.billed,
        paid: f.paid,
        outstanding: f.outstanding,
      })),
    };
  }
}

/** "87.5" for paid/billed, or null when nothing was billed. Exact: works in paisa. */
export function rate(paid: string, billed: string): string | null {
  const b = toPaisa(billed);
  if (b === 0n) return null;
  const tenths = (toPaisa(paid) * 1000n + b / 2n) / b; // rounded to 0.1 %
  return `${tenths / 10n}.${tenths % 10n}`;
}

function toPaisa(amount: string): bigint {
  const [int, frac = ''] = amount.split('.');
  return BigInt(int) * 100n + BigInt((frac + '00').slice(0, 2));
}

/** Real calendar dates, start ≤ end, at most 3 years, not starting in the future. */
function checkRange(from: string, to: string) {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  if (
    Number.isNaN(a.getTime()) ||
    Number.isNaN(b.getTime()) ||
    a.toISOString().slice(0, 10) !== from ||
    b.toISOString().slice(0, 10) !== to
  )
    throw new BadRequestException('Please pick real calendar dates');
  if (a > b)
    throw new BadRequestException(
      'The start date must be on or before the end date',
    );
  if ((b.getTime() - a.getTime()) / 86_400_000 > MAX_DAYS)
    throw new BadRequestException('A report can cover at most 3 years');
  if (from > dhakaToday())
    throw new BadRequestException('The start date cannot be in the future');
}
