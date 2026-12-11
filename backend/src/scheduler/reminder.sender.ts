import { Injectable, Logger } from '@nestjs/common';

export interface Reminder {
  invoiceId: string;
  guardianPhone: string;
  studentName: string;
  balance: string;
  /** Set for a due-soon heads-up; absent means the fee is already overdue. */
  dueDate?: string;
}

/**
 * The fake SMS gateway: one log line per reminder (real SMS is out of scope).
 * A separate provider so a test can swap in one that fails once.
 */
@Injectable()
export class ReminderSender {
  private readonly logger = new Logger('SMS');

  async send(r: Reminder): Promise<void> {
    this.logger.log(
      r.dueDate
        ? `to ${r.guardianPhone}: ${r.studentName}'s fee of ${r.balance} BDT is due on ${r.dueDate} (invoice ${r.invoiceId})`
        : `to ${r.guardianPhone}: ${r.studentName} has an overdue fee of ${r.balance} BDT (invoice ${r.invoiceId})`,
    );
  }
}
