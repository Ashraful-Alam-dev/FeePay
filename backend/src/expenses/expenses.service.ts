import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  actorName,
  AuditService,
  bdt,
  diff,
  personName,
} from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { afterCursor, toPage } from '../common/cursor';
import { dhakaMonthStart, dhakaToday } from '../common/dates';
import { DashboardService } from '../dashboard/dashboard.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import {
  expenseFiles,
  expenses,
  notifications,
  recurringBills,
  users,
} from '../db/schema';
import { FileStore } from '../imports/file-store';
import { money, toMoneyString } from '../money/money';
import { RedisService } from '../redis/redis.service';
import { JOB_EVENTS } from '../jobs/jobs.service';
import { checkUploads, MAX_FILES } from './upload';

export type ExpenseRow = typeof expenses.$inferSelect;
export type Category = ExpenseRow['category'];
export type ExpenseStatus = ExpenseRow['status'];

export interface RecurringInput {
  category: string;
  vendor: string;
  amount: string;
  dueDay: number;
  note?: string;
}

export interface RecurringUpdate {
  amount?: string;
  dueDay?: number;
  vendor?: string;
  active?: boolean;
  note?: string;
}

export const CATEGORY_LABELS: Record<Category, string> = {
  rent: 'Rent',
  electricity: 'Electricity',
  water: 'Water',
  gas: 'Gas',
  internet: 'Internet',
  phone: 'Phone',
  supplies: 'Supplies',
  maintenance: 'Maintenance',
  marketing: 'Marketing',
  transport: 'Transport',
  other: 'Other',
};

export interface ExpenseInput {
  category: Category;
  vendor: string;
  amount: string;
  dueDate: string;
  note?: string | null;
}

export interface ListQuery {
  cursor?: string;
  limit: number;
  status?: ExpenseStatus;
  category?: Category;
  from?: string; // due date range, inclusive
  to?: string;
  deleted?: boolean; // admin: show soft-deleted ones instead
}

const submitter = alias(users, 'submitter');
const approver = alias(users, 'approver');

/** Expenses and utility bills (D-035). Every money change is one transaction with its audit row. */
@Injectable()
export class ExpensesService {
  private readonly logger = new Logger(ExpensesService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly files: FileStore,
    private readonly audit: AuditService,
    private readonly dashboard: DashboardService,
  ) {}

  /** Cursor-paginated, newest first. Staff see only what they submitted. */
  async list(user: AuthUser, q: ListQuery) {
    const rows = await this.db
      .select({
        id: expenses.id,
        category: expenses.category,
        vendor: expenses.vendor,
        amount: expenses.amount,
        dueDate: expenses.dueDate,
        status: expenses.status,
        note: expenses.note,
        recurring: sql<boolean>`${expenses.recurringBillId} IS NOT NULL`,
        submittedBy: submitter.email,
        approvedBy: approver.email,
        approvedAt: expenses.approvedAt,
        paidAt: expenses.paidAt,
        deletedAt: expenses.deletedAt,
        createdAt: expenses.createdAt,
        files: sql<number>`(SELECT count(*)::int FROM expense_files f WHERE f.expense_id = ${expenses.id})`,
      })
      .from(expenses)
      .leftJoin(submitter, eq(submitter.id, expenses.submittedBy))
      .leftJoin(approver, eq(approver.id, expenses.approvedBy))
      .where(
        and(
          q.deleted && user.role === 'admin'
            ? sql`${expenses.deletedAt} IS NOT NULL`
            : isNull(expenses.deletedAt),
          user.role === 'staff' ? eq(expenses.submittedBy, user.id) : undefined,
          q.status ? eq(expenses.status, q.status) : undefined,
          q.category ? eq(expenses.category, q.category) : undefined,
          q.from ? gte(expenses.dueDate, q.from) : undefined,
          q.to ? lte(expenses.dueDate, q.to) : undefined,
          afterCursor(expenses.createdAt, expenses.id, q.cursor),
        ),
      )
      .orderBy(desc(expenses.createdAt), desc(expenses.id))
      .limit(q.limit + 1);
    const page = toPage(rows, q.limit, (r) => r.createdAt);
    return {
      ...page,
      items: page.items.map((r) => ({
        ...r,
        submittedBy: r.submittedBy ? personName(r.submittedBy) : 'Scheduler',
        approvedBy: r.approvedBy ? personName(r.approvedBy) : null,
      })),
    };
  }

  /** Totals for the cards above the list (same filters, no paging). */
  async summary(user: AuthUser, q: Omit<ListQuery, 'cursor' | 'limit'>) {
    const { rows } = await this.db.execute<{
      status: ExpenseStatus;
      count: number;
      total: string;
    }>(sql`
      SELECT status, count(*)::int AS count, coalesce(sum(amount), 0)::numeric(12,2)::text AS total
      FROM expenses
      WHERE deleted_at IS NULL
        ${user.role === 'staff' ? sql`AND submitted_by = ${user.id}` : sql``}
        ${q.category ? sql`AND category = ${q.category}` : sql``}
        ${q.from ? sql`AND due_date >= ${q.from}` : sql``}
        ${q.to ? sql`AND due_date <= ${q.to}` : sql``}
      GROUP BY status
    `);
    const by = Object.fromEntries(rows.map((r) => [r.status, r]));
    const pick = (s: ExpenseStatus) => ({
      count: by[s]?.count ?? 0,
      total: by[s]?.total ?? '0.00',
    });
    const today = dhakaToday();
    const { rows: due } = await this.db.execute<{
      count: number;
      total: string;
    }>(sql`
      SELECT count(*)::int AS count, coalesce(sum(amount), 0)::numeric(12,2)::text AS total
      FROM expenses
      WHERE deleted_at IS NULL AND status IN ('pending', 'approved')
        AND due_date <= (${today}::date + 3)
        ${user.role === 'staff' ? sql`AND submitted_by = ${user.id}` : sql``}
    `);
    return {
      pending: pick('pending'),
      approved: pick('approved'),
      rejected: pick('rejected'),
      paid: pick('paid'),
      dueSoon: due[0],
    };
  }

  async get(user: AuthUser, id: string) {
    const [row] = await this.db
      .select({
        expense: expenses,
        submittedBy: submitter.email,
        approvedBy: approver.email,
      })
      .from(expenses)
      .leftJoin(submitter, eq(submitter.id, expenses.submittedBy))
      .leftJoin(approver, eq(approver.id, expenses.approvedBy))
      .where(eq(expenses.id, id));
    if (!row || !this.canSee(user, row.expense))
      throw new NotFoundException('Expense not found');
    const files = await this.db
      .select({
        id: expenseFiles.id,
        name: expenseFiles.name,
        mime: expenseFiles.mime,
        size: expenseFiles.size,
        createdAt: expenseFiles.createdAt,
      })
      .from(expenseFiles)
      .where(eq(expenseFiles.expenseId, id))
      .orderBy(expenseFiles.createdAt);
    return {
      ...row.expense,
      submittedByName: row.submittedBy
        ? personName(row.submittedBy)
        : 'Scheduler',
      approvedByName: row.approvedBy ? personName(row.approvedBy) : null,
      files,
    };
  }

  async create(
    user: AuthUser,
    input: ExpenseInput,
    uploads: Express.Multer.File[] | undefined,
  ) {
    const checked = checkUploads(uploads);
    const amount = toMoneyString(money(input.amount));
    // Files first (outside the transaction: a slow upload must not hold row locks).
    const stored = await this.store(checked);
    try {
      const expense = await this.db.transaction(async (tx) => {
        const [e] = await tx
          .insert(expenses)
          .values({
            category: input.category,
            vendor: input.vendor.trim(),
            amount,
            dueDate: input.dueDate,
            note: input.note?.trim() || null,
            submittedBy: user.id,
          })
          .returning();
        if (stored.length) {
          await tx.insert(expenseFiles).values(
            stored.map((f) => ({
              ...f,
              expenseId: e.id,
              uploadedBy: user.id,
            })),
          );
        }
        await this.audit.record(
          {
            actor: user,
            action: 'expense.submitted',
            targetId: e.id,
            entity: 'expense',
            after: {
              category: e.category,
              vendor: e.vendor,
              amount: e.amount,
              dueDate: e.dueDate,
              status: e.status,
            },
            message: `${CATEGORY_LABELS[e.category]} expense of ${bdt(e.amount)} to ${e.vendor} (due ${e.dueDate}) submitted by ${actorName(user)}${stored.length ? ` with ${stored.length} ${stored.length === 1 ? 'file' : 'files'}` : ''}. Waiting for approval.`,
          },
          tx,
        );
        return e;
      });
      await this.dashboard.invalidateAll();
      return this.get(user, expense.id);
    } catch (err) {
      await Promise.all(
        stored.map((f) => this.files.remove(f.fileId).catch(() => undefined)),
      );
      throw err;
    }
  }

  /** Admin edits anything not yet paid; staff only their own pending ones. */
  async update(user: AuthUser, id: string, input: Partial<ExpenseInput>) {
    return this.change(user, id, 'expense.edited', (e) => {
      if (e.status === 'paid')
        throw new BadRequestException('A paid expense cannot be edited');
      if (
        user.role === 'staff' &&
        (e.submittedBy !== user.id || e.status !== 'pending')
      )
        throw new ForbiddenException(
          'You can only edit your own pending expenses',
        );
      return {
        set: {
          ...(input.category ? { category: input.category } : {}),
          ...(input.vendor ? { vendor: input.vendor.trim() } : {}),
          ...(input.amount
            ? { amount: toMoneyString(money(input.amount)) }
            : {}),
          ...(input.dueDate ? { dueDate: input.dueDate } : {}),
          ...(input.note !== undefined
            ? { note: input.note?.trim() || null }
            : {}),
        },
        message: (after, changed) =>
          `${CATEGORY_LABELS[after.category]} expense to ${after.vendor} edited by ${actorName(user)}: ${changed}.`,
      };
    });
  }

  approve(user: AuthUser, id: string) {
    return this.change(user, id, 'expense.approved', (e) => {
      if (e.status !== 'pending')
        throw new BadRequestException(
          `Only a pending expense can be approved (this one is ${e.status})`,
        );
      return {
        set: {
          status: 'approved',
          approvedBy: user.id,
          approvedAt: new Date(),
          rejectReason: null,
        },
        message: (after) =>
          `${CATEGORY_LABELS[after.category]} expense of ${bdt(after.amount)} to ${after.vendor} approved by ${actorName(user)}.`,
      };
    });
  }

  reject(user: AuthUser, id: string, reason: string) {
    return this.change(user, id, 'expense.rejected', (e) => {
      if (e.status !== 'pending')
        throw new BadRequestException(
          `Only a pending expense can be rejected (this one is ${e.status})`,
        );
      return {
        set: {
          status: 'rejected',
          approvedBy: user.id,
          approvedAt: new Date(),
          rejectReason: reason.trim(),
        },
        message: (after) =>
          `${CATEGORY_LABELS[after.category]} expense of ${bdt(after.amount)} to ${after.vendor} rejected by ${actorName(user)}: ${reason.trim()}.`,
      };
    });
  }

  markPaid(user: AuthUser, id: string, method: ExpenseRow['paidMethod']) {
    return this.change(user, id, 'expense.paid', (e) => {
      if (e.status !== 'approved')
        throw new BadRequestException(
          'Approve the expense before marking it paid',
        );
      return {
        set: {
          status: 'paid',
          paidAt: new Date(),
          paidBy: user.id,
          paidMethod: method,
        },
        message: (after) =>
          `${CATEGORY_LABELS[after.category]} expense of ${bdt(after.amount)} to ${after.vendor} marked paid (${method}) by ${actorName(user)}.`,
      };
    });
  }

  /** Soft delete: the row stays for the books, hidden from lists (D-035). */
  remove(user: AuthUser, id: string) {
    return this.change(
      user,
      id,
      'expense.deleted',
      (e) => {
        if (e.status === 'paid')
          throw new BadRequestException('A paid expense cannot be deleted');
        return {
          set: { deletedAt: new Date(), deletedBy: user.id },
          message: (after) =>
            `${CATEGORY_LABELS[after.category]} expense of ${bdt(after.amount)} to ${after.vendor} deleted by ${actorName(user)} (kept in the records, hidden from lists).`,
        };
      },
      true,
    );
  }

  restore(user: AuthUser, id: string) {
    return this.change(
      user,
      id,
      'expense.restored',
      () => ({
        set: { deletedAt: null, deletedBy: null },
        message: (after) =>
          `${CATEGORY_LABELS[after.category]} expense to ${after.vendor} restored by ${actorName(user)}.`,
      }),
      false,
      true,
    );
  }

  async addFiles(
    user: AuthUser,
    id: string,
    uploads: Express.Multer.File[] | undefined,
  ) {
    const e = await this.get(user, id);
    if (e.deletedAt) throw new NotFoundException('Expense not found');
    if (
      user.role === 'staff' &&
      (e.submittedBy !== user.id || e.status !== 'pending')
    )
      throw new ForbiddenException(
        'You can only add files to your own pending expenses',
      );
    const checked = checkUploads(uploads);
    if (!checked.length)
      throw new BadRequestException('Choose at least one file');
    if (e.files.length + checked.length > MAX_FILES)
      throw new BadRequestException(
        `An expense can have at most ${MAX_FILES} files (it has ${e.files.length})`,
      );
    const stored = await this.store(checked);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(expenseFiles)
        .values(
          stored.map((f) => ({ ...f, expenseId: id, uploadedBy: user.id })),
        );
      await this.audit.record(
        {
          actor: user,
          action: 'expense.files_added',
          targetId: id,
          entity: 'expense',
          after: { files: stored.map((f) => f.name) },
          message: `${stored.length} ${stored.length === 1 ? 'file' : 'files'} added to the expense to ${e.vendor} by ${actorName(user)}.`,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async openFile(user: AuthUser, id: string, fileId: string) {
    await this.get(user, id); // visibility check
    const [f] = await this.db
      .select()
      .from(expenseFiles)
      .where(and(eq(expenseFiles.id, fileId), eq(expenseFiles.expenseId, id)));
    if (!f) throw new NotFoundException('File not found');
    return { file: f, stream: await this.files.open(f.fileId) };
  }

  // ---------- internals ----------

  private canSee(user: AuthUser, e: ExpenseRow) {
    return user.role === 'admin' || (e.submittedBy === user.id && !e.deletedAt);
  }

  private async store(checked: ReturnType<typeof checkUploads>) {
    const out: { fileId: string; name: string; mime: string; size: number }[] =
      [];
    try {
      for (const f of checked) {
        const fileId = await this.files.put('feepay-expenses', f.buffer, f.ext);
        out.push({ fileId, name: f.name, mime: f.mime, size: f.size });
      }
      return out;
    } catch (err) {
      await Promise.all(
        out.map((f) => this.files.remove(f.fileId).catch(() => undefined)),
      );
      this.logger.warn(`upload failed: ${(err as Error).message}`);
      throw new BadRequestException('Could not store the files. Try again.');
    }
  }

  /**
   * Lock the row, check the rule, write the change and its audit entry (with only the
   * fields that changed, before and after) in one transaction.
   */
  private async change(
    user: AuthUser,
    id: string,
    action: string,
    rule: (e: ExpenseRow) => {
      set: Partial<typeof expenses.$inferInsert>;
      message: (after: ExpenseRow, changed: string) => string;
    },
    _deleting = false,
    restoring = false,
  ) {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`SELECT id FROM expenses WHERE id = ${id} FOR UPDATE`,
      );
      if (!rows[0]) throw new NotFoundException('Expense not found');
      const [before] = await tx
        .select()
        .from(expenses)
        .where(eq(expenses.id, id));
      if (!this.canSee(user, before) && !(restoring && user.role === 'admin'))
        throw new NotFoundException('Expense not found');
      if (before.deletedAt && !restoring)
        throw new NotFoundException('Expense not found');
      if (restoring && !before.deletedAt)
        throw new BadRequestException('This expense is not deleted');
      const { set, message } = rule(before);
      const [after] = await tx
        .update(expenses)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(expenses.id, id))
        .returning();
      const pick = (e: ExpenseRow) => ({
        category: e.category,
        vendor: e.vendor,
        amount: e.amount,
        dueDate: e.dueDate,
        note: e.note,
        status: e.status,
        rejectReason: e.rejectReason,
        paidMethod: e.paidMethod,
        deleted: !!e.deletedAt,
      });
      const d = diff(pick(before), pick(after));
      if (action === 'expense.edited' && !Object.keys(d.after).length)
        throw new BadRequestException('Nothing changed');
      const changed = Object.keys(d.after)
        .map((k) => `${k} ${fmt(d.before[k])} → ${fmt(d.after[k])}`)
        .join(', ');
      await this.audit.record(
        {
          actor: user,
          action,
          targetId: id,
          entity: 'expense',
          before: d.before,
          after: d.after,
          message: message(after, changed),
        },
        tx,
      );
    });
    await this.dashboard.invalidateAll(); // after COMMIT
    return this.get(user, id);
  }
}

const fmt = (v: unknown) =>
  v === null || v === undefined || v === '' ? '—' : String(v);

/**
 * Recurring bills (rent, internet) and the daily "due soon" check. Used by the api
 * (admin screens, "Create this month's bills now") and by the worker (cron).
 */
@Injectable()
export class RecurringBillsService {
  private readonly logger = new Logger(RecurringBillsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  /** Sets up a monthly bill (rent, internet...), with its audit row. */
  create(user: AuthUser, input: RecurringInput) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx
        .insert(recurringBills)
        .values({
          category: input.category as Category,
          vendor: input.vendor.trim(),
          amount: toMoneyString(money(input.amount)),
          dueDay: input.dueDay,
          note: input.note?.trim() || null,
          createdBy: user.id,
        })
        .returning();
      await this.audit.record(
        {
          actor: user,
          action: 'recurring_bill.created',
          targetId: b.id,
          entity: 'recurring_bill',
          after: { vendor: b.vendor, amount: b.amount, dueDay: b.dueDay },
          message: `Monthly ${CATEGORY_LABELS[b.category].toLowerCase()} bill to ${b.vendor} (${bdt(b.amount)}, due on day ${b.dueDay}) set up by ${actorName(user)}.`,
        },
        tx,
      );
      return b;
    });
  }

  /** Changes apply from the next month; the audit row lists old → new values. */
  update(user: AuthUser, id: string, input: RecurringUpdate) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(recurringBills)
        .where(eq(recurringBills.id, id))
        .for('update');
      if (!before) throw new NotFoundException('Bill not found');
      const [after] = await tx
        .update(recurringBills)
        .set({
          ...(input.amount
            ? { amount: toMoneyString(money(input.amount)) }
            : {}),
          ...(input.dueDay ? { dueDay: input.dueDay } : {}),
          ...(input.vendor ? { vendor: input.vendor.trim() } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
          ...(input.note !== undefined
            ? { note: input.note.trim() || null }
            : {}),
        })
        .where(eq(recurringBills.id, id))
        .returning();
      const pick = (b: typeof before) => ({
        vendor: b.vendor,
        amount: b.amount,
        dueDay: b.dueDay,
        active: b.active,
        note: b.note,
      });
      const d = diff(pick(before), pick(after));
      await this.audit.record(
        {
          actor: user,
          action: 'recurring_bill.edited',
          targetId: id,
          entity: 'recurring_bill',
          before: d.before,
          after: d.after,
          message: `Monthly bill to ${after.vendor} changed by ${actorName(user)}: ${
            Object.keys(d.after)
              .map((k) => `${k} ${String(d.before[k])} → ${String(d.after[k])}`)
              .join(', ') || 'no change'
          }. Applies from the next month.`,
        },
        tx,
      );
      return after;
    });
  }

  /** "Create this month's bills now": the same idempotent insert the 1st-of-month cron runs. */
  async generateNow(user: AuthUser) {
    const period = dhakaMonthStart();
    const result = await this.generate(period);
    if (result.created)
      await this.audit.record({
        actor: user,
        action: 'recurring_bill.generated',
        message: `${result.created} monthly ${result.created === 1 ? 'bill' : 'bills'} for ${period.slice(0, 7)} created by ${actorName(user)}.`,
      });
    return { period, ...result };
  }

  list() {
    return this.db
      .select()
      .from(recurringBills)
      .orderBy(desc(recurringBills.active), recurringBills.vendor);
  }

  /**
   * Creates the month's expense for every active bill. INSERT … ON CONFLICT DO NOTHING on
   * (recurring_bill_id, period): running it twice, or from two workers, creates each once.
   * Recurring expenses start as `approved` (the admin approved the bill once).
   */
  async generate(period: string): Promise<{ created: number; total: number }> {
    const { rows } = await this.db.execute<{ id: string }>(sql`
      INSERT INTO expenses (category, vendor, amount, due_date, status, note, recurring_bill_id, period, approved_by, approved_at)
      SELECT b.category, b.vendor, b.amount,
             (${period}::date + (b.due_day - 1)),
             'approved', b.note, b.id, ${period}::date, b.created_by, now()
      FROM recurring_bills b
      WHERE b.active
      ON CONFLICT ON CONSTRAINT expenses_recurring_period_unique DO NOTHING
      RETURNING id
    `);
    const [{ n }] = (
      await this.db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM recurring_bills WHERE active`,
      )
    ).rows;
    this.logger.log(
      `recurring bills ${period}: ${rows.length} created of ${n}`,
    );
    if (rows.length) {
      await this.redis.delPattern('dashboard:*');
      await this.redis.delPattern('report:*');
    }
    return { created: rows.length, total: n };
  }

  /**
   * Bills due within 3 days that are not paid yet → one bell notification each, for
   * every admin. dedupe_key makes a re-run on the same day a no-op.
   */
  async notifyDueSoon(today: string): Promise<number> {
    const due = await this.db
      .select()
      .from(expenses)
      .where(
        and(
          isNull(expenses.deletedAt),
          inArray(expenses.status, ['pending', 'approved']),
          gte(expenses.dueDate, today),
          sql`${expenses.dueDate} <= (${today}::date + 3)`,
        ),
      );
    let created = 0;
    for (const e of due) {
      const days = Math.round(
        (Date.parse(e.dueDate) - Date.parse(today)) / 86_400_000,
      );
      const when =
        days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
      const [n] = await this.db
        .insert(notifications)
        .values({
          userId: null,
          kind: 'bill.due_soon',
          title: `${CATEGORY_LABELS[e.category]} bill due ${when}`,
          body: `${bdt(e.amount)} to ${e.vendor}, due ${e.dueDate}${e.status === 'pending' ? ' (still waiting for approval)' : ''}.`,
          link: `/expenses?open=${e.id}`,
          dedupeKey: `bill-due-${e.id}-${today}`,
        })
        .onConflictDoNothing()
        .returning();
      if (n) {
        created++;
        await this.redis.publish(JOB_EVENTS, {
          kind: 'notification',
          notification: n,
        });
      }
    }
    if (created)
      await this.audit.record({
        actor: 'system',
        action: 'job.bills-due-soon',
        message: `${created} ${created === 1 ? 'bill is' : 'bills are'} due within 3 days; admins were notified.`,
      });
    return created;
  }
}
