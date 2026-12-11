import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';

@Injectable()
export class LateFeesService {
  private readonly logger = new Logger(LateFeesService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * One statement marks every unpaid/partial invoice past due as overdue, sets the late
   * fee from the plan and writes a late_fee ledger row for each.
   * Safe to rerun: the WHERE only matches 'unpaid'/'partial', and payments never move an
   * overdue invoice back, so the fee can't be added twice.
   * `today` comes from the job payload (Dhaka date), never CURRENT_DATE.
   */
  async apply(today: string): Promise<{ updated: number }> {
    const result = await this.db.execute(sql`
      WITH overdue AS (
        UPDATE invoices i
        SET status = 'overdue',
            late_fee = CASE WHEN i.fee_type = 'tuition' THEN fp.late_fee ELSE 0 END
        FROM students s
        JOIN fee_plans fp ON fp.id = s.fee_plan_id
        WHERE s.id = i.student_id
          AND i.status IN ('unpaid', 'partial')
          AND i.due_date < ${today}::date
        RETURNING i.id, i.student_id, i.late_fee, i.amount_due, i.amount_paid
      ),
      ledger AS (
        INSERT INTO ledger_entries (student_id, invoice_id, type, amount, balance_after)
        SELECT student_id, id, 'late_fee', late_fee, amount_due + late_fee - amount_paid
        FROM overdue
        WHERE late_fee > 0
        RETURNING 1
      )
      SELECT count(*)::int AS updated FROM overdue
    `);
    const updated = (result.rows[0] as { updated: number }).updated;
    this.logger.log(
      `late fees for ${today}: ${updated} invoice(s) became overdue`,
    );
    return { updated };
  }
}
