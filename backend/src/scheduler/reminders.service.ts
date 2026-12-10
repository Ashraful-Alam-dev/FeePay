import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { remindersLog } from '../db/schema';
import { ReminderSender } from './reminder.sender';

/**
 * One reminder per overdue invoice per Dhaka day.
 *
 * For each invoice, in ONE transaction: insert reminders_log (invoice, today)
 * ON CONFLICT DO NOTHING RETURNING id.
 * - No row back → already sent today (a retry or a second worker): skip.
 * - Row back → send, then COMMIT. If send throws, the row rolls back, so the
 *   job's retry sends again. At-least-once: a crash between send and COMMIT
 *   can send twice; it can never silently send zero times.
 */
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
}
