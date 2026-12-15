import { InjectQueue } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  actorName,
  AuditService,
  bdt,
  diff,
  monthName,
} from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { toMoneyString, money } from '../money/money';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import {
  employees,
  jobItems,
  payrollEntries,
  payrollRuns,
  payslips,
} from '../db/schema';
import { FileStore } from '../imports/file-store';
import { JobRow, JobsService } from '../jobs/jobs.service';
import { EMAIL_QUEUE, WORK_QUEUE } from '../queue/queue.config';
import { calculatePay, PayrollError, type SalaryType } from './calculate';
import { RedisService } from '../redis/redis.service';
import { idempotent } from '../common/idempotency';
import { Mailer } from './mailer';
import { renderPayslipPdf } from './payslip.pdf';

export const CALC_TYPE = 'payroll.calculate';
export const EMAIL_TYPE = 'payroll.email';
export const CALC_JOB = 'payroll.calculate';
export const EMAIL_JOB = 'payslip.email';
export const EMAIL_OPTS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 10_000 },
};

export type Run = typeof payrollRuns.$inferSelect;
export type Employee = typeof employees.$inferSelect;

export interface EmployeeInput {
  name: string;
  email: string;
  phone?: string | null;
  designation: string;
  salaryType: SalaryType;
  rate: string;
  userId?: string | null;
}

export interface EntryInput {
  classes?: number;
  hours?: string;
  bonus?: string;
  advance?: string;
  deduction?: string;
  note?: string | null;
}

const EDITABLE: Run['status'][] = ['draft', 'review'];

/**
 * Payroll (D-038). One run per month (UNIQUE period). The admin fills the month's
 * sheet, clicks "Run payroll": a job works out each payslip and its PDF in the
 * background. After review, "Send payslips" queues one email job per person,
 * rate limited and retried, optionally at a later time. Nothing is ever duplicated:
 * payslips are UNIQUE (run, employee) and recalculated in place, and each email job
 * checks the payslip was not emailed already.
 */
@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(WORK_QUEUE) private readonly work: Queue,
    @InjectQueue(EMAIL_QUEUE) private readonly email: Queue,
    private readonly jobs: JobsService,
    private readonly files: FileStore,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
    private readonly redis: RedisService,
  ) {}

  // ---------- employees ----------

  listEmployees() {
    return this.db
      .select()
      .from(employees)
      .where(isNull(employees.deletedAt))
      .orderBy(desc(employees.active), asc(employees.name));
  }

  async createEmployee(user: AuthUser, input: EmployeeInput) {
    try {
      return await this.db.transaction(async (tx) => {
        const [e] = await tx
          .insert(employees)
          .values({
            ...input,
            email: input.email.trim().toLowerCase(),
            rate: toMoneyString(money(input.rate)),
          })
          .returning();
        await this.audit.record(
          {
            actor: user,
            action: 'employee.created',
            targetId: e.id,
            entity: 'employee',
            after: { name: e.name, salaryType: e.salaryType, rate: e.rate },
            message: `${e.name} (${e.designation}) added to payroll by ${actorName(user)}: ${rateText(e.salaryType, e.rate)}.`,
          },
          tx,
        );
        return e;
      });
    } catch (err) {
      if (isUnique(err))
        throw new ConflictException(
          'An employee with this email already exists',
        );
      throw err;
    }
  }

  /** Salary changes are audited with the old and new values. */
  async updateEmployee(
    user: AuthUser,
    id: string,
    input: Partial<EmployeeInput> & { active?: boolean },
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(employees)
        .where(eq(employees.id, id))
        .for('update');
      if (!before || before.deletedAt)
        throw new NotFoundException('Employee not found');
      const [after] = await tx
        .update(employees)
        .set({
          ...(input.name ? { name: input.name.trim() } : {}),
          ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.designation
            ? { designation: input.designation.trim() }
            : {}),
          ...(input.salaryType ? { salaryType: input.salaryType } : {}),
          ...(input.rate ? { rate: toMoneyString(money(input.rate)) } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        })
        .where(eq(employees.id, id))
        .returning();
      const pick = (e: Employee) => ({
        name: e.name,
        email: e.email,
        designation: e.designation,
        salaryType: e.salaryType,
        rate: e.rate,
        active: e.active,
      });
      const d = diff(pick(before), pick(after));
      if (!Object.keys(d.after).length) return after;
      const salary = 'rate' in d.after || 'salaryType' in d.after;
      await this.audit.record(
        {
          actor: user,
          action: salary ? 'employee.salary_changed' : 'employee.edited',
          targetId: id,
          entity: 'employee',
          before: d.before,
          after: d.after,
          message: salary
            ? `${after.name}'s salary changed by ${actorName(user)}: ${rateText(before.salaryType, before.rate)} → ${rateText(after.salaryType, after.rate)}.`
            : `${after.name}'s details changed by ${actorName(user)}: ${Object.keys(d.after).join(', ')}.`,
        },
        tx,
      );
      return after;
    });
  }

  // ---------- runs ----------

  async listRuns() {
    return this.db
      .select()
      .from(payrollRuns)
      .orderBy(desc(payrollRuns.period))
      .limit(24);
  }

  /** The month's draft run with a sheet row for every active employee. Idempotent. */
  async ensureDraft(
    period: string,
    createdBy: string | null = null,
  ): Promise<Run> {
    await this.db
      .insert(payrollRuns)
      .values({ period, createdBy })
      .onConflictDoNothing({ target: payrollRuns.period });
    const run = await this.runFor(period);
    if (run.status === 'draft' || run.status === 'review') {
      await this.db.execute(sql`
        INSERT INTO payroll_entries (run_id, employee_id)
        SELECT ${run.id}, e.id FROM employees e WHERE e.active AND e.deleted_at IS NULL
        ON CONFLICT ON CONSTRAINT payroll_entries_run_employee_unique DO NOTHING
      `);
    }
    return run;
  }

  /** Opens the month's sheet if needed and returns it. */
  async openDraft(period: string, userId?: string) {
    await this.ensureDraft(period, userId);
    return this.getRun(period);
  }

  async getRun(period: string) {
    const run = await this.runFor(period);
    const rows = await this.db
      .select({
        entry: payrollEntries,
        employee: employees,
        payslip: payslips,
      })
      .from(payrollEntries)
      .innerJoin(employees, eq(employees.id, payrollEntries.employeeId))
      .leftJoin(
        payslips,
        and(
          eq(payslips.runId, payrollEntries.runId),
          eq(payslips.employeeId, payrollEntries.employeeId),
        ),
      )
      .where(eq(payrollEntries.runId, run.id))
      .orderBy(asc(employees.name));
    return {
      run,
      rows: rows.map((r) => ({
        employee: {
          id: r.employee.id,
          name: r.employee.name,
          designation: r.employee.designation,
          email: r.employee.email,
          salaryType: r.employee.salaryType,
          rate: r.employee.rate,
          active: r.employee.active,
        },
        entry: r.entry,
        payslip: r.payslip
          ? { ...r.payslip, hasPdf: !!r.payslip.fileId, fileId: undefined }
          : null,
      })),
    };
  }

  async updateEntry(
    user: AuthUser,
    period: string,
    employeeId: string,
    input: EntryInput,
  ) {
    return this.db.transaction(async (tx) => {
      const [run] = await tx
        .select()
        .from(payrollRuns)
        .where(eq(payrollRuns.period, period))
        .for('update');
      if (!run) throw new NotFoundException('No payroll for this month yet');
      if (!EDITABLE.includes(run.status))
        throw new ConflictException(
          `Payroll for ${monthName(period)} is ${run.status}; it can no longer be edited`,
        );
      const [before] = await tx
        .select()
        .from(payrollEntries)
        .where(
          and(
            eq(payrollEntries.runId, run.id),
            eq(payrollEntries.employeeId, employeeId),
          ),
        );
      if (!before)
        throw new NotFoundException('This person is not on the sheet');
      const [after] = await tx
        .update(payrollEntries)
        .set({
          ...(input.classes !== undefined ? { classes: input.classes } : {}),
          ...(input.hours !== undefined ? { hours: input.hours } : {}),
          ...(input.bonus !== undefined
            ? { bonus: toMoneyString(money(input.bonus)) }
            : {}),
          ...(input.advance !== undefined
            ? { advance: toMoneyString(money(input.advance)) }
            : {}),
          ...(input.deduction !== undefined
            ? { deduction: toMoneyString(money(input.deduction)) }
            : {}),
          ...(input.note !== undefined
            ? { note: input.note?.trim() || null }
            : {}),
        })
        .where(eq(payrollEntries.id, before.id))
        .returning();
      const pick = (e: typeof before) => ({
        classes: e.classes,
        hours: Number(e.hours).toFixed(2),
        bonus: e.bonus,
        advance: e.advance,
        deduction: e.deduction,
        note: e.note,
      });
      const d = diff(pick(before), pick(after));
      if (Object.keys(d.after).length) {
        const [emp] = await tx
          .select()
          .from(employees)
          .where(eq(employees.id, employeeId));
        await this.audit.record(
          {
            actor: user,
            action: 'payroll.entry_changed',
            targetId: employeeId,
            entity: 'payroll_entry',
            before: d.before,
            after: d.after,
            message: `${monthName(period)} payroll for ${emp.name} changed by ${actorName(user)}: ${Object.keys(
              d.after,
            )
              .map(
                (k) =>
                  `${k} ${String(d.before[k] ?? '—')} → ${String(d.after[k] ?? '—')}`,
              )
              .join(', ')}.`,
          },
          tx,
        );
        // Calculated payslips no longer match the sheet: back to draft until run again.
        if (run.status === 'review')
          await tx
            .update(payrollRuns)
            .set({ status: 'draft' })
            .where(eq(payrollRuns.id, run.id));
      }
      return after;
    });
  }

  /** "Run payroll" once per Idempotency-Key: a double click starts one calculation. */
  startRun(user: AuthUser, period: string, key: string | undefined) {
    return idempotent(this.redis, 'payroll-run', user, key, { p: period }, () =>
      this.run(user, period),
    );
  }

  /**
   * "Send payslips" once per Idempotency-Key, now or at `sendAt` (at most a month ahead;
   * a time already past means now).
   */
  scheduleSend(
    user: AuthUser,
    period: string,
    sendAtIso: string | undefined,
    key: string | undefined,
  ) {
    const sendAt = sendAtIso ? new Date(sendAtIso) : undefined;
    if (sendAt && sendAt.getTime() > Date.now() + 31 * 86_400_000)
      throw new BadRequestException('Schedule at most a month ahead');
    return idempotent(
      this.redis,
      'payroll-send',
      user,
      key,
      { p: period, sendAt: sendAtIso ?? null },
      () =>
        this.send(
          user,
          period,
          sendAt && sendAt.getTime() > Date.now() ? sendAt : undefined,
        ),
    );
  }

  /**
   * "Run payroll for [month]": returns at once with the job to watch. A run already
   * calculating returns the same job; a sent one is refused. Recalculating a draft or
   * review run updates the same payslips (UNIQUE run+employee), never adds new ones.
   */
  async run(
    user: AuthUser | null,
    period: string,
  ): Promise<{ run: Run; job: JobRow }> {
    const draft = await this.ensureDraft(period, user?.id ?? null);
    const result = await this.db.transaction(async (tx) => {
      const [run] = await tx
        .select()
        .from(payrollRuns)
        .where(eq(payrollRuns.id, draft.id))
        .for('update');
      if (run.status === 'calculating' && run.calcJobId) {
        const job = await this.jobs.get(run.calcJobId);
        if (job && (job.status === 'queued' || job.status === 'running'))
          return { run, job, fresh: false };
      }
      if (run.status === 'sending' || run.status === 'completed')
        throw new ConflictException(
          `Payslips for ${monthName(period)} were already sent; payroll can't be run again`,
        );
      const people = await tx
        .select({ id: employees.id, name: employees.name })
        .from(payrollEntries)
        .innerJoin(employees, eq(employees.id, payrollEntries.employeeId))
        .where(eq(payrollEntries.runId, run.id));
      if (!people.length)
        throw new BadRequestException(
          'Nobody is on the payroll sheet. Add employees first.',
        );
      const job = await this.jobs.create(
        {
          type: CALC_TYPE,
          title: `Payroll for ${monthName(period)}`,
          unit: 'payslips',
          params: { key: period, runId: run.id },
          link: `/payroll/${period.slice(0, 7)}`,
          createdBy: user?.id ?? null,
          items: people.map((p) => ({ ref: p.id, label: p.name })),
        },
        tx,
      );
      const [updated] = await tx
        .update(payrollRuns)
        .set({ status: 'calculating', calcJobId: job.id })
        .where(eq(payrollRuns.id, run.id))
        .returning();
      return { run: updated, job, fresh: true };
    });
    if (result.fresh) {
      // After COMMIT, so the worker always finds the rows.
      await this.work.add(
        CALC_JOB,
        {
          jobId: result.job.id,
          runId: result.run.id,
          label: monthName(period),
        },
        {
          jobId: `payroll-${result.job.id}`,
        },
      );
      trace(
        'queue',
        `add work/${CALC_JOB} jobId=payroll-${result.job.id} (${monthName(period)}, ${result.job.total} payslips)`,
      );
      if (user)
        await this.audit.record({
          actor: user,
          action: 'payroll.run',
          targetId: result.run.id,
          entity: 'payroll_run',
          message: `${actorName(user)} ran payroll for ${monthName(period)} (${result.job.total} payslips).`,
        });
    }
    return { run: result.run, job: result.job };
  }

  /** Worker: calculate and render the payslips of a run (all, or only `refs`). */
  async calculate(jobId: string, runId: string, refs?: string[]) {
    await this.jobs.start(jobId);
    const [run] = await this.db
      .select()
      .from(payrollRuns)
      .where(eq(payrollRuns.id, runId));
    const sheet = await this.db
      .select({ entry: payrollEntries, employee: employees })
      .from(payrollEntries)
      .innerJoin(employees, eq(employees.id, payrollEntries.employeeId))
      .where(
        and(
          eq(payrollEntries.runId, runId),
          refs?.length ? inArray(payrollEntries.employeeId, refs) : undefined,
        ),
      );
    for (const { entry, employee } of sheet) {
      const [done] = await this.db
        .select({ status: jobItems.status })
        .from(jobItems)
        .where(and(eq(jobItems.jobId, jobId), eq(jobItems.ref, employee.id)));
      if (done?.status === 'done') continue; // a retried BullMQ job resumes, never redoes
      try {
        await this.calculateOne(run, entry, employee);
        await this.jobs.item(jobId, employee.id, true);
      } catch (err) {
        const msg =
          err instanceof PayrollError
            ? err.message
            : `Could not make the payslip: ${(err as Error).message}`;
        await this.jobs.item(jobId, employee.id, false, msg);
        if (!(err instanceof PayrollError))
          this.logger.warn(
            `payslip ${employee.name}: ${(err as Error).message}`,
          );
      }
    }
    await this.afterCalc(jobId, runId);
  }

  private async calculateOne(
    run: Run,
    entry: typeof payrollEntries.$inferSelect,
    employee: Employee,
  ) {
    const pay = calculatePay({
      salaryType: employee.salaryType,
      rate: employee.rate,
      classes: entry.classes,
      hours: entry.hours,
      bonus: entry.bonus,
      advance: entry.advance,
      deduction: entry.deduction,
    });
    const values = {
      runId: run.id,
      employeeId: employee.id,
      salaryType: employee.salaryType,
      rate: employee.rate,
      ...pay,
      status: 'calculated' as const,
      error: null,
      updatedAt: new Date(),
    };
    const [slip] = await this.db
      .insert(payslips)
      .values(values)
      .onConflictDoUpdate({
        target: [payslips.runId, payslips.employeeId],
        set: values,
      })
      .returning();
    const pdf = await renderPayslipPdf({
      ...pay,
      month: monthName(run.period),
      employee,
      salaryType: employee.salaryType,
      rate: employee.rate,
      note: entry.note,
      generatedAt: new Date(),
    });
    const fileId = await this.files.put('feepay-payslips', pdf, 'pdf');
    const [old] = await this.db
      .select({ fileId: payslips.fileId })
      .from(payslips)
      .where(eq(payslips.id, slip.id));
    await this.db
      .update(payslips)
      .set({ fileId, status: 'generated' })
      .where(eq(payslips.id, slip.id));
    if (old?.fileId && old.fileId !== fileId)
      await this.files.remove(old.fileId).catch(() => undefined);
  }

  /** When every payslip is handled: totals, and review (or back to draft if some failed). */
  private async afterCalc(jobId: string, runId: string) {
    const job = await this.jobs.get(jobId);
    if (!job || (job.status !== 'done' && job.status !== 'failed')) return;
    const { rows } = await this.db.execute<{ gross: string; net: string }>(sql`
      SELECT coalesce(sum(gross), 0)::numeric(12,2)::text AS gross, coalesce(sum(net), 0)::numeric(12,2)::text AS net
      FROM payslips WHERE run_id = ${runId}`);
    await this.db
      .update(payrollRuns)
      .set({
        status: job.status === 'done' ? 'review' : 'draft',
        totalGross: rows[0].gross,
        totalNet: rows[0].net,
        calculatedAt: new Date(),
      })
      .where(
        and(eq(payrollRuns.id, runId), eq(payrollRuns.status, 'calculating')),
      );
  }

  /** "Retry failed items" on a calculation job. */
  async retryCalc(job: JobRow, refs: string[]) {
    const runId = (job.params as { runId: string }).runId;
    await this.db
      .update(payrollRuns)
      .set({ status: 'calculating', calcJobId: job.id })
      .where(eq(payrollRuns.id, runId));
    await this.work.add(
      CALC_JOB,
      { jobId: job.id, runId, refs, label: job.title },
      { jobId: `payroll-${job.id}-r${Date.now()}` },
    );
    trace(
      'queue',
      `add work/${CALC_JOB} retry of ${job.id} for ${refs.length} payslip(s)`,
    );
  }

  /**
   * "Send payslips" (after a confirm dialog): one email job per payslip, at `sendAt` or
   * now. Rate limited and retried by the email worker. A second click returns the same job.
   */
  async send(
    user: AuthUser,
    period: string,
    sendAt?: Date,
  ): Promise<{ run: Run; job: JobRow }> {
    const result = await this.db.transaction(async (tx) => {
      const [run] = await tx
        .select()
        .from(payrollRuns)
        .where(eq(payrollRuns.period, period))
        .for('update');
      if (!run) throw new NotFoundException('No payroll for this month yet');
      if (run.status === 'sending' || run.status === 'completed') {
        const job = run.emailJobId ? await this.jobs.get(run.emailJobId) : null;
        if (job) return { run, job, fresh: false };
      }
      if (run.status !== 'review')
        throw new ConflictException(
          'Run payroll and check the payslips before sending them',
        );
      const slips = await tx
        .select({
          id: payslips.id,
          name: employees.name,
          status: payslips.status,
        })
        .from(payslips)
        .innerJoin(employees, eq(employees.id, payslips.employeeId))
        .where(eq(payslips.runId, run.id));
      if (!slips.length || slips.some((s) => s.status === 'calculated'))
        throw new ConflictException(
          'Some payslips have no PDF yet. Run payroll again.',
        );
      const job = await this.jobs.create(
        {
          type: EMAIL_TYPE,
          title: `Payslip emails for ${monthName(period)}`,
          unit: 'payslips',
          params: {
            key: period,
            runId: run.id,
            sendAt: sendAt?.toISOString() ?? null,
          },
          link: `/payroll/${period.slice(0, 7)}`,
          createdBy: user.id,
          items: slips.map((s) => ({ ref: s.id, label: s.name })),
        },
        tx,
      );
      const [updated] = await tx
        .update(payrollRuns)
        .set({ status: 'sending', emailJobId: job.id, sendAt: sendAt ?? null })
        .where(eq(payrollRuns.id, run.id))
        .returning();
      await this.audit.record(
        {
          actor: user,
          action: 'payroll.send',
          targetId: run.id,
          entity: 'payroll_run',
          after: {
            payslips: slips.length,
            sendAt: sendAt?.toISOString() ?? 'now',
          },
          message: `${actorName(user)} sent ${slips.length} payslips for ${monthName(period)}${sendAt ? `, scheduled for ${sendAt.toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })}` : ''}. Total net pay ${bdt(run.totalNet)}.`,
        },
        tx,
      );
      return { run: updated, job, fresh: true, slips };
    });
    // Salaries count as an expense in the reports from the moment they are sent.
    if (result.fresh) await this.redis.delPattern('report:*');
    if (result.fresh && 'slips' in result) {
      const delay = sendAt ? Math.max(0, sendAt.getTime() - Date.now()) : 0;
      await this.enqueueEmails(
        result.job.id,
        result.slips!.map((s) => s.id),
        delay,
      );
      if (delay === 0) await this.jobs.start(result.job.id);
    }
    return { run: result.run, job: result.job };
  }

  async enqueueEmails(jobId: string, ids: string[], delay = 0, suffix = '') {
    await this.email.addBulk(
      ids.map((id) => ({
        name: EMAIL_JOB,
        data: { jobId, payslipId: id },
        opts: { ...EMAIL_OPTS, delay, jobId: `payslip-${id}${suffix}` },
      })),
    );
    trace(
      'queue',
      `addBulk email/${EMAIL_JOB} × ${ids.length}${delay ? ` delayed ${Math.round(delay / 60000)} min` : ''} (3 tries, exponential backoff)`,
    );
  }

  /** Worker: email one payslip. Already emailed: skip (never twice). */
  async emailOne(
    jobId: string,
    payslipId: string,
    attempt: number,
    maxAttempts: number,
    unrecoverable = false,
  ) {
    const [row] = await this.db
      .select({ slip: payslips, employee: employees, run: payrollRuns })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
      .where(eq(payslips.id, payslipId));
    if (!row) return 'missing';
    const job = await this.jobs.get(jobId);
    if (job?.status === 'queued') await this.jobs.start(jobId);
    if (row.slip.status === 'emailed') {
      await this.jobs.item(jobId, payslipId, true);
      await this.afterEmail(jobId, row.run.id);
      return 'already';
    }
    try {
      if (!row.slip.fileId)
        throw new Error('The payslip PDF is missing; run payroll again');
      const pdf = await streamToBuffer(await this.files.open(row.slip.fileId));
      const month = monthName(row.run.period);
      await this.mailer.send({
        to: { email: row.employee.email, name: row.employee.name },
        subject: `Your payslip for ${month}`,
        html: `<p>Dear ${escapeHtml(row.employee.name)},</p><p>Your payslip for <b>${month}</b> is attached. Net pay: <b>${bdt(row.slip.net)}</b>.</p><p>— FeePay</p>`,
        attachment: {
          name: `payslip-${row.run.period.slice(0, 7)}-${slug(row.employee.name)}.pdf`,
          content: pdf,
        },
      });
    } catch (err) {
      const final =
        unrecoverable ||
        attempt >= maxAttempts ||
        (err as Error).name === 'UnrecoverableError';
      if (final) {
        const msg = (err as Error).message;
        await this.db
          .update(payslips)
          .set({ status: 'failed', error: msg.slice(0, 500) })
          .where(eq(payslips.id, payslipId));
        await this.jobs.item(jobId, payslipId, false, msg);
        await this.afterEmail(jobId, row.run.id);
      }
      throw err;
    }
    await this.db
      .update(payslips)
      .set({ status: 'emailed', error: null, emailedAt: new Date() })
      .where(eq(payslips.id, payslipId));
    await this.jobs.item(jobId, payslipId, true);
    await this.afterEmail(jobId, row.run.id);
    return 'sent';
  }

  private async afterEmail(jobId: string, runId: string) {
    const job = await this.jobs.get(jobId);
    if (job?.status === 'done')
      await this.db
        .update(payrollRuns)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(payrollRuns.id, runId));
  }

  async retryEmails(job: JobRow, refs: string[]) {
    await this.db
      .update(payslips)
      .set({ status: 'generated', error: null })
      .where(and(inArray(payslips.id, refs), eq(payslips.status, 'failed')));
    await this.enqueueEmails(job.id, refs, 0, `-r${Date.now()}`);
  }

  async payslipFile(id: string) {
    const [row] = await this.db
      .select({
        slip: payslips,
        name: employees.name,
        period: payrollRuns.period,
      })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
      .where(eq(payslips.id, id));
    if (!row?.slip.fileId)
      throw new NotFoundException('No PDF for this payslip yet');
    return {
      name: `payslip-${row.period.slice(0, 7)}-${slug(row.name)}.pdf`,
      stream: await this.files.open(row.slip.fileId),
    };
  }

  private async runFor(period: string): Promise<Run> {
    const [run] = await this.db
      .select()
      .from(payrollRuns)
      .where(eq(payrollRuns.period, period));
    if (!run)
      throw new NotFoundException(`No payroll for ${monthName(period)} yet`);
    return run;
  }
}

/** Shown in the audit log and the employee list: "25,000.00 BDT a month". */
export function rateText(type: SalaryType, rate: string) {
  return type === 'fixed'
    ? `${bdt(rate)} a month`
    : type === 'per_class'
      ? `${bdt(rate)} per class`
      : `${bdt(rate)} per hour`;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );

async function streamToBuffer(s: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s)
    chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as string));
  return Buffer.concat(chunks);
}

function isUnique(err: unknown) {
  for (
    let e = err as { code?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  )
    if (e.code === '23505') return true;
  return false;
}
