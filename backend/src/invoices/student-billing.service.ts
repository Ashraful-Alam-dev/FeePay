import { BadRequestException, Injectable } from '@nestjs/common';
import {
  actorName,
  AuditService,
  bdt,
  monthName,
} from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { batchScope } from '../auth/auth.types';
import { DashboardService } from '../dashboard/dashboard.service';
import { money } from '../money/money';
import { StudentsService } from '../students/students.service';
import { InvoicesService } from './invoices.service';

export type FeeType = 'tuition' | 'admission' | 'exam' | 'transport' | 'other';

export interface NewInvoice {
  studentId: string;
  feeType: FeeType;
  title?: string;
  amount: string;
  dueDate: string;
}

const FEE_LABELS: Record<FeeType, string> = {
  tuition: 'Tuition',
  admission: 'Admission fee',
  exam: 'Exam fee',
  transport: 'Transport fee',
  other: 'Other fee',
};

/**
 * What staff do with invoices, for their own batch: bill the month, add a one-off fee,
 * read a student's invoices and ledger. Each change clears the dashboard cache and is
 * audited. The billing itself (SQL) is InvoicesService, which the worker also uses.
 */
@Injectable()
export class StudentBillingService {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly students: StudentsService,
    private readonly dashboard: DashboardService,
    private readonly audit: AuditService,
  ) {}

  /** The month's tuition invoices for the staff member's batch. Safe to repeat. */
  async generateForBatch(user: AuthUser, period: string) {
    const result = await this.invoices.generateForPeriod(period, user.batch);
    await this.dashboard.invalidateAll();
    await this.audit.record({
      actor: user,
      action: 'invoices.generated',
      message:
        result.created > 0
          ? `${result.created} tuition invoices for ${monthName(period)} (batch ${user.batch}) created by ${actorName(user)}`
          : `${actorName(user)} ran tuition invoices for ${monthName(period)} (batch ${user.batch}); every student already had one`,
    });
    return result;
  }

  /** A one-off fee or an extra tuition invoice for a student in the user's batch. */
  async create(user: AuthUser, input: NewInvoice) {
    if (money(input.amount).lte(0))
      throw new BadRequestException('Amount must be greater than 0');
    const student = await this.students.get(batchScope(user), input.studentId); // 404 outside the batch
    const inv = await this.invoices.createOne(input);
    await this.dashboard.invalidate(student.batch);
    const what = input.title?.trim() || FEE_LABELS[input.feeType];
    await this.audit.record({
      actor: user,
      action: 'invoice.created',
      targetId: inv.id,
      message: `New invoice "${what}" of ${bdt(inv.amountDue)} created for ${student.studentCode} (${student.name}) by ${actorName(user)}`,
    });
    return inv;
  }

  async invoicesOf(user: AuthUser, studentId: string) {
    await this.students.get(batchScope(user), studentId); // 404 if not in the user's batch
    return this.invoices.listForStudent(batchScope(user), studentId);
  }

  async ledgerOf(user: AuthUser, studentId: string) {
    await this.students.get(batchScope(user), studentId);
    return this.invoices.ledgerForStudent(batchScope(user), studentId);
  }
}
