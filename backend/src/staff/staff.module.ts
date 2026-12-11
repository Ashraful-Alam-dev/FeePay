import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { actorName, AuditService, bdt } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { dhakaMonthStart, dhakaToday } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { ReminderSender } from '../scheduler/reminder.sender';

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
        (SELECT count(*)::int FROM payments p
           WHERE p.recorded_by = u.id
             AND date_trunc('month', p.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${monthStart}::date) AS payments_this_month,
        (SELECT coalesce(sum(p.amount), 0)::numeric(12,2)::text FROM payments p
           WHERE p.recorded_by = u.id
             AND date_trunc('month', p.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${monthStart}::date) AS collected_this_month,
        (SELECT coalesce(sum(p.amount), 0)::numeric(12,2)::text FROM payments p
           WHERE p.recorded_by = u.id) AS collected_all_time,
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
    private readonly sender: ReminderSender,
    private readonly audit: AuditService,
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
          count(*) FILTER (WHERE (p.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date)::int AS today_count,
          coalesce(sum(p.amount) FILTER (WHERE (p.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date), 0)::numeric(12,2)::text AS today_amount,
          count(*) FILTER (WHERE date_trunc('month', p.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${month}::date)::int AS month_count,
          coalesce(sum(p.amount) FILTER (WHERE date_trunc('month', p.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${month}::date), 0)::numeric(12,2)::text AS month_amount
        FROM payments p WHERE p.recorded_by = ${user.id}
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
        EXISTS (SELECT 1 FROM reminders_log r JOIN invoices i2 ON i2.id = r.invoice_id
                WHERE i2.student_id = s.id AND r.sent_on = ${today}::date) AS reminded_today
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
   * Sends the guardian one reminder for everything overdue, at most once a day per
   * student: reminders_log is UNIQUE (invoice, day), the same table the nightly job uses.
   */
  async remind(user: AuthUser, studentId: string) {
    const today = dhakaToday();
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        name: string;
        student_code: string;
        guardian_phone: string;
        invoice_id: string | null;
        balance: string | null;
      }>(sql`
        SELECT s.id, s.name, s.student_code, s.guardian_phone, i.id AS invoice_id,
          (i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2)::text AS balance
        FROM students s
        LEFT JOIN invoices i ON i.student_id = s.id AND i.status = 'overdue'
        WHERE s.id = ${studentId} AND s.batch = ${user.batch}
      `);
      if (rows.length === 0) throw new NotFoundException('Student not found');
      const overdue = rows.filter((r) => r.invoice_id);
      if (overdue.length === 0)
        throw new ConflictException('Nothing is overdue for this student');
      const inserted = await tx.execute(sql`
        INSERT INTO reminders_log (invoice_id, sent_on)
        SELECT unnest(${`{${overdue.map((r) => r.invoice_id).join(',')}}`}::uuid[]), ${today}::date
        ON CONFLICT DO NOTHING
      `);
      if ((inserted.rowCount ?? 0) === 0)
        throw new ConflictException(
          'This guardian already got a reminder today',
        );
      const s = rows[0];
      const total = overdue
        .reduce((t, r) => t + Math.round(Number(r.balance) * 100), 0)
        .toString()
        .padStart(3, '0');
      const balance = `${total.slice(0, -2)}.${total.slice(-2)}`;
      await this.sender.send({
        invoiceId: overdue.map((r) => r.invoice_id).join(','),
        guardianPhone: s.guardian_phone,
        studentName: s.name,
        balance,
      });
      await this.audit.record(
        {
          actor: user,
          action: 'reminder.sent',
          targetId: s.id,
          message: `${actorName(user)} sent ${s.student_code} (${s.name})'s guardian a reminder for ${bdt(balance)} overdue`,
        },
        tx,
      );
      return { sentTo: s.guardian_phone, balance };
    });
  }
}

@Controller('staff')
class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly myDay: MyDayService,
  ) {}

  @Roles('admin')
  @Get('performance')
  async performance() {
    const month = dhakaMonthStart();
    return { month, staff: await this.staff.performance(month) };
  }

  @Roles('staff')
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.myDay.summary(user);
  }

  @Roles('staff')
  @Post('reminders/:studentId')
  @HttpCode(201)
  remind(
    @CurrentUser() user: AuthUser,
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ) {
    return this.myDay.remind(user, studentId);
  }
}

@Module({
  controllers: [StaffController],
  providers: [StaffService, MyDayService, ReminderSender],
})
export class StaffModule {}
