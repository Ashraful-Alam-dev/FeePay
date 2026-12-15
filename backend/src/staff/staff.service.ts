import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dhakaMonthStart } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';

export interface StaffPerformance {
  id: string;
  email: string;
  batch: string;
  activeStudents: number;
  /** Payments this staff member recorded, this Dhaka month and all time. */
  paymentsThisMonth: number;
  collectedThisMonth: string;
  collectedAllTime: string;
  /** Their batch's invoices for this month: billed vs paid so far. */
  billedThisMonth: string;
  paidThisMonth: string;
  /** paidThisMonth / billedThisMonth, 0-100, one decimal; null when nothing was billed. */
  collectionRate: number | null;
  /** Everything still owed in their batch, and how many of those invoices are overdue. */
  outstanding: string;
  overdueInvoices: number;
}

/**
 * How well each staff member collects fees. Two views, because one alone misleads:
 * - what *they* recorded (payments.recorded_by), and
 * - how much of *their batch's* bill for this month is paid (the collection rate).
 * Several staff can share a batch; they then share the batch numbers.
 */
@Injectable()
export class StaffService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** This Dhaka month's numbers, with the month they are for. */
  async performanceThisMonth() {
    const month = dhakaMonthStart();
    return { month, staff: await this.performance(month) };
  }

  async performance(monthStart: string): Promise<StaffPerformance[]> {
    const { rows } = await this.db.execute<{
      id: string;
      email: string;
      batch: string;
      active_students: number;
      payments_this_month: number;
      collected_this_month: string;
      collected_all_time: string;
      billed_this_month: string;
      paid_this_month: string;
      outstanding: string;
      overdue_invoices: number;
    }>(sql`
      SELECT u.id, u.email, u.batch,
        (SELECT count(*)::int FROM students s
           WHERE s.batch = u.batch AND s.status = 'active') AS active_students,
        -- Net cash each person handled: payments they recorded minus refunds they gave back
        -- (voided payments never count). Same fee_cash view as every other total.
        (SELECT count(*)::int FROM fee_cash c
           WHERE c.handled_by = u.id AND c.kind = 'payment'
             AND date_trunc('month', c.at AT TIME ZONE 'Asia/Dhaka')::date = ${monthStart}::date) AS payments_this_month,
        (SELECT coalesce(sum(c.amount), 0)::numeric(12,2)::text FROM fee_cash c
           WHERE c.handled_by = u.id
             AND date_trunc('month', c.at AT TIME ZONE 'Asia/Dhaka')::date = ${monthStart}::date) AS collected_this_month,
        (SELECT coalesce(sum(c.amount), 0)::numeric(12,2)::text FROM fee_cash c
           WHERE c.handled_by = u.id) AS collected_all_time,
        (SELECT coalesce(sum(i.amount_due + i.late_fee), 0)::numeric(12,2)::text
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE s.batch = u.batch AND i.period = ${monthStart}::date) AS billed_this_month,
        (SELECT coalesce(sum(i.amount_paid), 0)::numeric(12,2)::text
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE s.batch = u.batch AND i.period = ${monthStart}::date) AS paid_this_month,
        (SELECT coalesce(sum(i.amount_due + i.late_fee - i.amount_paid), 0)::numeric(12,2)::text
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE s.batch = u.batch AND i.status <> 'paid') AS outstanding,
        (SELECT count(*)::int
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE s.batch = u.batch AND i.status = 'overdue') AS overdue_invoices
      FROM users u
      WHERE u.role = 'staff'
      ORDER BY u.batch, u.email
    `);
    return rows.map((r) => {
      const billed = Number(r.billed_this_month); // display ratio only, never stored
      return {
        id: r.id,
        email: r.email,
        batch: r.batch,
        activeStudents: r.active_students,
        paymentsThisMonth: r.payments_this_month,
        collectedThisMonth: r.collected_this_month,
        collectedAllTime: r.collected_all_time,
        billedThisMonth: r.billed_this_month,
        paidThisMonth: r.paid_this_month,
        collectionRate:
          billed > 0
            ? Math.round((Number(r.paid_this_month) / billed) * 1000) / 10
            : null,
        outstanding: r.outstanding,
        overdueInvoices: r.overdue_invoices,
      };
    });
  }
}
