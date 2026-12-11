import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { remindersLog } from '../db/schema';
import { ReminderSender } from './reminder.sender';

/**
 * One reminder per overdue invoice per Dhaka day. Per invoice, in one transaction, we
 * insert into reminders_log ON CONFLICT DO NOTHING. No row back means it already went
 * out today, so we skip. Otherwise we send, then COMMIT; if the send throws, the row
 * rolls back and the retry sends again. At-least-once: a crash between send and COMMIT
 * can send twice, but never zero times.
 */
/** Guardians get a heads-up this many days before the due date. */
export const DUE_SOON_DAYS = 3;

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sender: ReminderSender,
  ) {}

  async send(today: string): Promise<{ sent: number }> {
    const { rows } = await this.db.execute<{
      invoice_id: string;
      guardian_phone: string;
      name: string;
      balance: string;
    }>(sql`
      SELECT i.id AS invoice_id, s.guardian_phone, s.name,
             (i.amount_due + i.late_fee - i.amount_paid)::text AS balance
      FROM invoices i JOIN students s ON s.id = i.student_id
      WHERE i.status = 'overdue' AND s.status = 'active'
      ORDER BY i.id
    `);

    let sent = 0;
    for (const r of rows) {
      const didSend = await this.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(remindersLog)
          .values({ invoiceId: r.invoice_id, sentOn: today })
          .onConflictDoNothing()
          .returning({ id: remindersLog.id });
        if (inserted.length === 0) return false; // already sent today
        await this.sender.send({
          invoiceId: r.invoice_id,
          guardianPhone: r.guardian_phone,
          studentName: r.name,
          balance: r.balance,
        });
        return true;
      });
      if (didSend) sent += 1;
    }
    this.logger.log(
      `reminders for ${today}: ${sent} sent, ${rows.length - sent} already sent`,
    );
    return { sent };
  }

  /**
   * A heads-up before the due date: unpaid or partly paid invoices of active students
   * due exactly DUE_SOON_DAYS after `today`. Same reminders_log rule as above, so a
   * rerun on the same day sends nothing; the next day the invoice no longer matches.
   */
  async sendDueSoon(today: string): Promise<{ sent: number }> {
    const { rows } = await this.db.execute<{
      invoice_id: string;
      guardian_phone: string;
      name: string;
      balance: string;
      due_date: string;
    }>(sql`
      SELECT i.id AS invoice_id, s.guardian_phone, s.name,
             (i.amount_due + i.late_fee - i.amount_paid)::text AS balance,
             to_char(i.due_date, 'YYYY-MM-DD') AS due_date
      FROM invoices i JOIN students s ON s.id = i.student_id
      WHERE i.status IN ('unpaid', 'partial') AND s.status = 'active'
        AND i.due_date = ${today}::date + ${DUE_SOON_DAYS}::int
      ORDER BY i.id
    `);

    let sent = 0;
    for (const r of rows) {
      const didSend = await this.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(remindersLog)
          .values({ invoiceId: r.invoice_id, sentOn: today })
          .onConflictDoNothing()
          .returning({ id: remindersLog.id });
        if (inserted.length === 0) return false; // already sent today
        await this.sender.send({
          invoiceId: r.invoice_id,
          guardianPhone: r.guardian_phone,
          studentName: r.name,
          balance: r.balance,
          dueDate: r.due_date,
        });
        return true;
      });
      if (didSend) sent += 1;
    }
    this.logger.log(
      `due-soon reminders for ${today}: ${sent} sent, ${rows.length - sent} already sent`,
    );
    return { sent };
  }
}
