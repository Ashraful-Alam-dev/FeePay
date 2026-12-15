import { InjectQueue } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { actorName, AuditService, bdt } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { afterCursor, toPage } from '../common/cursor';
import { dhakaToday } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { feeReminders, jobs, students } from '../db/schema';
import { JobRow, JobsService } from '../jobs/jobs.service';
import { REMINDERS_QUEUE } from '../queue/queue.config';
import { RedisService } from '../redis/redis.service';
import { DEFAULT_MONTHLY_LIMIT, smsQuotaKey } from './quota';
import { SmsSender } from './sms.sender';

export type Kind = 'before_3' | 'due_day' | 'after_7' | 'manual';
export type ReminderRow = typeof feeReminders.$inferSelect;

export const DELIVER = 'deliver';
/** 3 tries, 5 s then 10 s apart (exponential). */
export const DELIVER_OPTS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5000 },
};
export const DAILY_TYPE = 'reminders.daily';

export const KIND_LABEL: Record<Kind, string> = {
  before_3: '3 days before',
  due_day: 'Due date',
  after_7: '7 days overdue',
  manual: 'Sent by staff',
};

const day = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

function message(
  kind: Kind,
  name: string,
  amount: string,
  due: string | null,
  fee: string,
) {
  const money = bdt(amount);
  switch (kind) {
    case 'before_3':
      return `FeePay: ${name}'s ${fee} of ${money} is due on ${day(due!)}. Please pay before then. Thank you.`;
    case 'due_day':
      return `FeePay: ${name}'s ${fee} of ${money} is due ${due === dhakaToday() ? 'today' : `since ${day(due!)}`}. Please pay to avoid a late fee.`;
    case 'after_7':
      return `FeePay: ${name}'s ${fee} of ${money} is overdue since ${day(due!)}. Please pay as soon as you can.`;
    case 'manual':
      return `FeePay: a reminder that ${name} has ${money} in fees to pay. Please contact the office if you have questions.`;
  }
}

/**
 * Fee reminders (D-037). The daily run finds what is due and writes one outbox row per
 * reminder (UNIQUE dedupe_key: never queued twice), then queues one BullMQ job per row.
 * The worker sends it with 3 tries and a rate limit, and records sent/failed on the row.
 *
 * Windows instead of exact days, so a missed day catches up:
 *   before_3  today in [due-3, due-1]   due_day  today in [due, due+6]
 *   after_7   today in [due+7, due+30]
 */
@Injectable()
export class FeeRemindersService {
  private readonly logger = new Logger(FeeRemindersService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(REMINDERS_QUEUE) private readonly queue: Queue,
    private readonly jobs: JobsService,
    private readonly sender: SmsSender,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  /** "Run today's reminders now" for the staff member's batch: the same idempotent run as the 08:00 cron. */
  async runForBatch(user: AuthUser) {
    const { job, queued } = await this.plan(dhakaToday(), user.id, user.batch);
    await this.audit.record({
      actor: user,
      action: 'reminders.run',
      message: `${actorName(user)} ran today's fee reminders for batch ${user.batch}: ${queued} new ${queued === 1 ? 'reminder' : 'reminders'} queued.`,
    });
    return { job, queued };
  }

  /** Outbox counts plus this month's SMS quota (used / limit). */
  async statsWithQuota(user: AuthUser) {
    const used = Number(
      (await this.redis.client
        .get(this.redis.key(smsQuotaKey(dhakaToday().slice(0, 7))))
        .catch(() => '0')) ?? 0,
    );
    const limit = Number(
      this.config.get('REMINDER_MONTHLY_LIMIT') ?? DEFAULT_MONTHLY_LIMIT,
    );
    return this.stats(user, limit, used);
  }

  /** The daily run (cron 08:00 or "Run now"). Safe to run any number of times a day. */
  async plan(
    today: string,
    createdBy: string | null = null,
    batch: string | null = null, // null = every batch (the 08:00 cron)
  ): Promise<{ job: JobRow; queued: number }> {
    const existing = await this.findDaily(today);
    const job =
      existing ??
      (await this.jobs.create({
        type: DAILY_TYPE,
        title: `Fee reminders for ${day(today)}`,
        unit: 'reminders',
        params: { key: today },
        createdBy,
      }));
    if (!existing) {
      await this.db
        .update(jobs)
        .set({ link: `/reminders?job=${job.id}` })
        .where(eq(jobs.id, job.id));
    }

    const { rows } = await this.db.execute<{
      id: string;
      kind: Kind;
      name: string;
    }>(sql`
      WITH due AS (
        SELECT i.id AS invoice_id, i.student_id, i.due_date, i.fee_type, i.title,
               (i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2) AS balance,
               s.name, s.guardian_phone,
               CASE
                 WHEN ${today}::date BETWEEN i.due_date - 3 AND i.due_date - 1 THEN 'before_3'
                 WHEN ${today}::date BETWEEN i.due_date AND i.due_date + 6 THEN 'due_day'
                 WHEN ${today}::date BETWEEN i.due_date + 7 AND i.due_date + 30 THEN 'after_7'
               END AS kind
        FROM invoices i JOIN students s ON s.id = i.student_id
        WHERE s.status = 'active' AND i.status <> 'paid'
          AND i.amount_due + i.late_fee - i.amount_paid > 0
          AND (${batch}::text IS NULL OR s.batch = ${batch})
      )
      INSERT INTO fee_reminders (dedupe_key, kind, student_id, invoice_id, "to", amount, due_date, message, job_id)
      SELECT d.invoice_id || ':' || d.kind, d.kind::reminder_kind, d.student_id, d.invoice_id,
             d.guardian_phone, d.balance, d.due_date, '', ${job.id}
      FROM due d WHERE d.kind IS NOT NULL
      ON CONFLICT (dedupe_key) DO NOTHING
      RETURNING id, kind, (SELECT name FROM students WHERE id = student_id) AS name
    `);

    // A repeat run that finds nothing new leaves the day's job as it is.
    if (existing && rows.length === 0) {
      this.logger.log(`reminders ${today}: nothing new (job ${job.id})`);
      return { job: existing, queued: 0 };
    }
    await this.jobs.start(job.id);

    // Messages are written in TypeScript (dates and money formatting), right after.
    if (rows.length) {
      const fresh = await this.db
        .select({
          id: feeReminders.id,
          kind: feeReminders.kind,
          amount: feeReminders.amount,
          dueDate: feeReminders.dueDate,
          name: students.name,
          feeType: sql<string>`(SELECT coalesce(i.title, i.fee_type::text) FROM invoices i WHERE i.id = ${feeReminders.invoiceId})`,
        })
        .from(feeReminders)
        .innerJoin(students, eq(students.id, feeReminders.studentId))
        .where(
          inArray(
            feeReminders.id,
            rows.map((r) => r.id),
          ),
        );
      for (const r of fresh) {
        const fee =
          r.feeType === 'tuition' ? 'tuition fee' : `${r.feeType} fee`;
        await this.db
          .update(feeReminders)
          .set({ message: message(r.kind, r.name, r.amount, r.dueDate, fee) })
          .where(eq(feeReminders.id, r.id));
      }
      await this.jobs.addItems(
        job.id,
        rows.map((r) => ({
          ref: r.id,
          label: `${r.name} · ${KIND_LABEL[r.kind]}`,
        })),
      );
      await this.enqueue(rows.map((r) => r.id));
    }

    const current = (await this.jobs.get(job.id))!;
    if (current.total === 0)
      await this.jobs.finish(job.id, { result: { queued: 0 } });
    this.logger.log(
      `reminders ${today}: ${rows.length} queued (job ${job.id})`,
    );
    return { job: (await this.jobs.get(job.id))!, queued: rows.length };
  }

  /** One BullMQ job per outbox row; the jobId makes a double add a no-op. */
  async enqueue(ids: string[], suffix = '') {
    if (!ids.length) return;
    await this.queue.addBulk(
      ids.map((id) => ({
        name: DELIVER,
        data: { reminderId: id },
        opts: { ...DELIVER_OPTS, jobId: `rem-${id}${suffix}` },
      })),
    );
    trace(
      'queue',
      `addBulk reminders/${DELIVER} × ${ids.length} (3 tries, exponential backoff)`,
    );
  }

  /**
   * Sends one reminder (called by the worker for each attempt). Already sent or
   * skipped: nothing to do. Paid meanwhile: skipped. On the last failed attempt the row
   * is marked failed; earlier failures rethrow so BullMQ retries.
   */
  async deliver(
    id: string,
    attempt: number,
    maxAttempts: number,
  ): Promise<'sent' | 'skipped' | 'already'> {
    const [r] = await this.db
      .select()
      .from(feeReminders)
      .where(eq(feeReminders.id, id));
    if (!r) return 'already';
    if (r.status === 'sent' || r.status === 'skipped') return 'already';

    if (r.invoiceId) {
      const { rows } = await this.db.execute<{ owed: boolean }>(sql`
        SELECT (status <> 'paid' AND amount_due + late_fee - amount_paid > 0) AS owed
        FROM invoices WHERE id = ${r.invoiceId}`);
      if (!rows[0]?.owed) {
        await this.db
          .update(feeReminders)
          .set({ status: 'skipped', error: 'Paid before it was sent' })
          .where(eq(feeReminders.id, id));
        if (r.jobId) await this.jobs.item(r.jobId, id, true);
        return 'skipped';
      }
    }

    try {
      await this.sender.send(r.to, r.message);
    } catch (err) {
      const final = attempt >= maxAttempts;
      const msg = (err as Error).message;
      await this.db
        .update(feeReminders)
        .set({
          attempts: attempt,
          error: msg.slice(0, 500),
          ...(final ? { status: 'failed' as const } : {}),
        })
        .where(eq(feeReminders.id, id));
      if (final && r.jobId) await this.jobs.item(r.jobId, id, false, msg);
      throw err;
    }
    await this.db
      .update(feeReminders)
      .set({
        status: 'sent',
        attempts: attempt,
        error: null,
        sentAt: new Date(),
      })
      .where(eq(feeReminders.id, id));
    if (r.jobId) await this.jobs.item(r.jobId, id, true);
    return 'sent';
  }

  /** "Retry failed items" on a daily run: back to queued, a fresh queue job each. */
  async retry(ids: string[]) {
    if (!ids.length) return;
    await this.db
      .update(feeReminders)
      .set({ status: 'queued', error: null })
      .where(
        and(inArray(feeReminders.id, ids), eq(feeReminders.status, 'failed')),
      );
    await this.enqueue(ids, `-r${Date.now()}`);
  }

  /** Staff "Remind" on My collections: one per student per day, everything overdue. */
  async manual(user: AuthUser, studentId: string) {
    const today = dhakaToday();
    const { rows } = await this.db.execute<{
      name: string;
      student_code: string;
      guardian_phone: string;
      overdue: string | null;
    }>(sql`
      SELECT s.name, s.student_code, s.guardian_phone,
        (SELECT sum(i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2)::text
         FROM invoices i WHERE i.student_id = s.id AND i.status = 'overdue') AS overdue
      FROM students s
      WHERE s.id = ${studentId} AND (${user.role === 'admin'} OR s.batch = ${user.batch})
    `);
    const s = rows[0];
    if (!s) throw new NotFoundException('Student not found');
    if (!s.overdue)
      throw new ConflictException('Nothing is overdue for this student');
    const [row] = await this.db
      .insert(feeReminders)
      .values({
        dedupeKey: `manual:${studentId}:${today}`,
        kind: 'manual',
        studentId,
        to: s.guardian_phone,
        amount: s.overdue,
        message: message('manual', s.name, s.overdue, null, 'fees'),
        requestedBy: user.id,
      })
      .onConflictDoNothing()
      .returning();
    if (!row)
      throw new ConflictException('This guardian already got a reminder today');
    await this.enqueue([row.id]);
    await this.audit.record({
      actor: user,
      action: 'reminder.queued',
      targetId: studentId,
      entity: 'fee_reminder',
      after: { to: row.to, amount: row.amount },
      message: `${actorName(user)} queued a reminder to ${s.student_code} (${s.name})'s guardian for ${bdt(s.overdue)} overdue`,
    });
    return {
      id: row.id,
      sentTo: row.to,
      balance: row.amount,
      status: row.status,
    };
  }

  /** The outbox, cursor-paginated. Staff see their own batch. */
  async list(
    user: AuthUser,
    q: {
      cursor?: string;
      limit: number;
      status?: string;
      kind?: string;
      jobId?: string;
    },
  ) {
    const rows = await this.db
      .select({
        id: feeReminders.id,
        kind: feeReminders.kind,
        status: feeReminders.status,
        to: feeReminders.to,
        amount: feeReminders.amount,
        dueDate: feeReminders.dueDate,
        message: feeReminders.message,
        attempts: feeReminders.attempts,
        error: feeReminders.error,
        sentAt: feeReminders.sentAt,
        createdAt: feeReminders.createdAt,
        studentId: students.id,
        studentCode: students.studentCode,
        studentName: students.name,
        batch: students.batch,
      })
      .from(feeReminders)
      .innerJoin(students, eq(students.id, feeReminders.studentId))
      .where(
        and(
          user.role === 'staff' ? eq(students.batch, user.batch!) : undefined,
          q.status ? eq(feeReminders.status, q.status as never) : undefined,
          q.kind ? eq(feeReminders.kind, q.kind as never) : undefined,
          q.jobId ? eq(feeReminders.jobId, q.jobId) : undefined,
          afterCursor(feeReminders.createdAt, feeReminders.id, q.cursor),
        ),
      )
      .orderBy(desc(feeReminders.createdAt), desc(feeReminders.id))
      .limit(q.limit + 1);
    return toPage(rows, q.limit, (r) => r.createdAt);
  }

  async stats(user: AuthUser, limit: number, used: number) {
    const today = dhakaToday();
    const { rows } = await this.db.execute<{
      status: string;
      today: number;
      month: number;
    }>(sql`
      SELECT r.status,
        count(*) FILTER (WHERE (r.created_at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date)::int AS today,
        count(*) FILTER (WHERE date_trunc('month', r.created_at AT TIME ZONE 'Asia/Dhaka')::date = date_trunc('month', ${today}::date)::date)::int AS month
      FROM fee_reminders r JOIN students s ON s.id = r.student_id
      ${user.role === 'staff' ? sql`WHERE s.batch = ${user.batch}` : sql``}
      GROUP BY r.status
    `);
    const latest = await this.db
      .select()
      .from(jobs)
      .where(eq(jobs.type, DAILY_TYPE))
      .orderBy(desc(jobs.createdAt))
      .limit(1);
    return {
      today,
      byStatus: Object.fromEntries(
        rows.map((r) => [r.status, { today: r.today, month: r.month }]),
      ),
      quota: { used, limit },
      latestRun: latest[0] ?? null,
    };
  }

  private async findDaily(today: string) {
    const [row] = await this.db
      .select()
      .from(jobs)
      .where(
        and(eq(jobs.type, DAILY_TYPE), sql`${jobs.params}->>'key' = ${today}`),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(1);
    return row ?? null;
  }
}
