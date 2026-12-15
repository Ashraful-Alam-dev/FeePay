import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { actorName } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { dhakaMonthStart, dhakaToday } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { FeeRemindersService } from '../reminders/fee-reminders.service';
import { StaffService } from './staff.service';

export interface DueStudent {
  id: string;
  studentCode: string;
  name: string;
  guardianPhone: string;
  owed: string;
  openInvoices: number;
  overdueInvoices: number;
  oldestDueDate: string;
  remindedToday: boolean;
}

/** A staff member's own day: what they collected, how their batch is doing, who still owes. */
@Injectable()
export class MyDayService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly staff: StaffService,
    private readonly reminders: FeeRemindersService,
  ) {}

  async summary(user: AuthUser) {
    const today = dhakaToday();
    const month = dhakaMonthStart();
    const [mine] = (
      await this.db.execute<{
        today_count: number;
        today_amount: string;
        month_count: number;
        month_amount: string;
      }>(sql`
        SELECT
          count(*) FILTER (WHERE c.kind = 'payment' AND (c.at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date)::int AS today_count,
          coalesce(sum(c.amount) FILTER (WHERE (c.at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date), 0)::numeric(12,2)::text AS today_amount,
          count(*) FILTER (WHERE c.kind = 'payment' AND date_trunc('month', c.at AT TIME ZONE 'Asia/Dhaka')::date = ${month}::date)::int AS month_count,
          coalesce(sum(c.amount) FILTER (WHERE date_trunc('month', c.at AT TIME ZONE 'Asia/Dhaka')::date = ${month}::date), 0)::numeric(12,2)::text AS month_amount
        FROM fee_cash c WHERE c.handled_by = ${user.id}
      `)
    ).rows;

    // Same numbers as the admin's staff page, so both agree; rank is by collection rate.
    const all = await this.staff.performance(month);
    const ranked = [...all].sort(
      (a, b) => (b.collectionRate ?? -1) - (a.collectionRate ?? -1),
    );
    const me = all.find((s) => s.id === user.id);

    const due = await this.db.execute<{
      id: string;
      student_code: string;
      name: string;
      guardian_phone: string;
      owed: string;
      open_invoices: number;
      overdue_invoices: number;
      oldest_due_date: string;
      reminded_today: boolean;
    }>(sql`
      SELECT s.id, s.student_code, s.name, s.guardian_phone,
        sum(i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2)::text AS owed,
        count(*)::int AS open_invoices,
        count(*) FILTER (WHERE i.status = 'overdue')::int AS overdue_invoices,
        to_char(min(i.due_date), 'YYYY-MM-DD') AS oldest_due_date,
        EXISTS (SELECT 1 FROM fee_reminders r WHERE r.student_id = s.id
                AND (r.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date
                AND r.status <> 'failed') AS reminded_today
      FROM students s JOIN invoices i ON i.student_id = s.id
      WHERE s.batch = ${user.batch} AND i.status <> 'paid'
      GROUP BY s.id
      ORDER BY count(*) FILTER (WHERE i.status = 'overdue') DESC, min(i.due_date), s.name
    `);

    return {
      name: actorName(user),
      batch: user.batch,
      today,
      month,
      collectedToday: { count: mine.today_count, amount: mine.today_amount },
      collectedThisMonth: {
        count: mine.month_count,
        amount: mine.month_amount,
      },
      batchRate: me?.collectionRate ?? null,
      billedThisMonth: me?.billedThisMonth ?? '0.00',
      paidThisMonth: me?.paidThisMonth ?? '0.00',
      outstanding: me?.outstanding ?? '0.00',
      rank: me ? ranked.findIndex((s) => s.id === me.id) + 1 : null,
      staffCount: all.length,
      due: due.rows.map((r): DueStudent => ({
        id: r.id,
        studentCode: r.student_code,
        name: r.name,
        guardianPhone: r.guardian_phone,
        owed: r.owed,
        openInvoices: r.open_invoices,
        overdueInvoices: r.overdue_invoices,
        oldestDueDate: r.oldest_due_date,
        remindedToday: r.reminded_today,
      })),
    };
  }

  /**
   * Queues one reminder to the guardian for everything overdue, at most once a day per
   * student. It goes through the fee reminder outbox and queue like the daily ones (D-037).
   */
  remind(user: AuthUser, studentId: string) {
    return this.reminders.manual(user, studentId);
  }
}
