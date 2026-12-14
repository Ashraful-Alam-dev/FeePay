import { InjectQueue } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { bdt, monthName } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { dhakaToday } from '../common/dates';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { FileStore } from '../imports/file-store';
import { JobRow, JobsService } from '../jobs/jobs.service';
import { WORK_QUEUE } from '../queue/queue.config';
import { RedisService } from '../redis/redis.module';
import { TableSpec, toCsv, toPdf } from './table-file';

export const REPORT_TYPE = 'report.generate';
export const REPORT_JOB = 'report.generate';
const TTL = 5 * 60;

export type ReportKind = 'income-expense' | 'batch-revenue' | 'defaulters';
export const REPORT_TITLES: Record<ReportKind, string> = {
  'income-expense': 'Income vs expense',
  'batch-revenue': 'Batch-wise revenue',
  defaulters: 'Defaulters list',
};

export interface MonthRow {
  month: string;
  income: string; // payments received − refunds
  expenses: string; // bills paid
  salaries: string; // payroll net of sent runs
  profit: string;
}
export interface BatchRow {
  batch: string;
  students: number;
  billed: string;
  collected: string;
  outstanding: string;
  rate: number | null;
}
export interface DefaulterRow {
  id: string;
  studentCode: string;
  name: string;
  batch: string;
  guardianPhone: string;
  overdueInvoices: number;
  owed: string;
  oldestDue: string;
  daysOverdue: number;
}

const monthStart = (m: string) => `${m}-01`;
const addMonths = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/**
 * Finance reports (D-036). The summary page reads small aggregates, cached in Redis for
 * 5 minutes under keys with the month (report:summary:2026-12); any payment, refund,
 * expense or payroll change deletes report:*. Full reports (CSV/PDF) are built by a
 * background job and offered as a download when ready.
 */
@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(WORK_QUEUE) private readonly work: Queue,
    private readonly jobs: JobsService,
    private readonly files: FileStore,
    private readonly redis: RedisService,
  ) {}

  // ---------- the summary page ----------

  async summary(month: string) {
    const key = `report:summary:${month}`;
    const cached = await this.redis.getJson<Record<string, unknown>>(key);
    if (cached) return { ...cached, cached: true };
    const from = addMonths(month, -5);
    const [trend, batches, defaulters, categories] = await Promise.all([
      this.monthly(from, month),
      this.batchRevenue(month, month),
      this.defaulters(),
      this.expenseByCategory(month),
    ]);
    const current = trend[trend.length - 1];
    const result = {
      month,
      computedAt: new Date().toISOString(),
      current,
      trend,
      batches,
      expenseByCategory: categories,
      defaulters: {
        count: defaulters.length,
        owed: sumStr(defaulters.map((d) => d.owed)),
        top: defaulters.slice(0, 8),
      },
    };
    await this.redis.setJson(key, result, TTL);
    return { ...result, cached: false };
  }

  async monthly(from: string, to: string): Promise<MonthRow[]> {
    const { rows } = await this.db.execute<{
      month: string;
      income: string;
      expenses: string;
      salaries: string;
      profit: string;
    }>(sql`
      WITH months AS (
        SELECT generate_series(${monthStart(from)}::date, ${monthStart(to)}::date, interval '1 month')::date AS m
      ),
      inc AS (
        SELECT date_trunc('month', p.created_at AT TIME ZONE 'Asia/Dhaka')::date AS m, sum(p.amount) AS v
        FROM payments p WHERE p.voided_at IS NULL GROUP BY 1
      ),
      ref AS (
        SELECT date_trunc('month', r.created_at AT TIME ZONE 'Asia/Dhaka')::date AS m, sum(r.amount) AS v
        FROM refunds r GROUP BY 1
      ),
      exp AS (
        SELECT date_trunc('month', e.paid_at AT TIME ZONE 'Asia/Dhaka')::date AS m, sum(e.amount) AS v
        FROM expenses e WHERE e.status = 'paid' AND e.deleted_at IS NULL GROUP BY 1
      ),
      sal AS (
        SELECT period AS m, sum(total_net) AS v FROM payroll_runs
        WHERE status IN ('sending', 'completed') GROUP BY 1
      )
      SELECT to_char(months.m, 'YYYY-MM') AS month,
        (coalesce(inc.v, 0) - coalesce(ref.v, 0))::numeric(12,2)::text AS income,
        coalesce(exp.v, 0)::numeric(12,2)::text AS expenses,
        coalesce(sal.v, 0)::numeric(12,2)::text AS salaries,
        (coalesce(inc.v, 0) - coalesce(ref.v, 0) - coalesce(exp.v, 0) - coalesce(sal.v, 0))::numeric(12,2)::text AS profit
      FROM months
      LEFT JOIN inc ON inc.m = months.m LEFT JOIN ref ON ref.m = months.m
      LEFT JOIN exp ON exp.m = months.m LEFT JOIN sal ON sal.m = months.m
      ORDER BY months.m
    `);
    return rows;
  }

  async expenseByCategory(month: string) {
    const { rows } = await this.db.execute<{
      category: string;
      total: string;
    }>(sql`
      SELECT category::text, sum(amount)::numeric(12,2)::text AS total FROM expenses
      WHERE status = 'paid' AND deleted_at IS NULL
        AND date_trunc('month', paid_at AT TIME ZONE 'Asia/Dhaka')::date = ${monthStart(month)}::date
      GROUP BY category ORDER BY sum(amount) DESC
    `);
    return rows;
  }

  /** Billed = invoices due in the range; collected = payments made in the range. */
  async batchRevenue(from: string, to: string): Promise<BatchRow[]> {
    const start = monthStart(from);
    const end = monthStart(addMonths(to, 1));
    const { rows } = await this.db.execute<{
      batch: string;
      students: number;
      billed: string;
      collected: string;
      outstanding: string;
    }>(sql`
      SELECT s.batch,
        count(DISTINCT s.id) FILTER (WHERE s.status = 'active')::int AS students,
        coalesce((SELECT sum(i.amount_due + i.late_fee) FROM invoices i JOIN students s2 ON s2.id = i.student_id
                  WHERE s2.batch = s.batch AND i.due_date >= ${start}::date AND i.due_date < ${end}::date), 0)::numeric(12,2)::text AS billed,
        coalesce((SELECT sum(p.amount) FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN students s2 ON s2.id = i.student_id
                  WHERE s2.batch = s.batch AND p.voided_at IS NULL
                    AND (p.created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${start}::date
                    AND (p.created_at AT TIME ZONE 'Asia/Dhaka')::date < ${end}::date), 0)::numeric(12,2)::text AS collected,
        coalesce((SELECT sum(i.amount_due + i.late_fee - i.amount_paid) FROM invoices i JOIN students s2 ON s2.id = i.student_id
                  WHERE s2.batch = s.batch AND i.status <> 'paid'), 0)::numeric(12,2)::text AS outstanding
      FROM students s GROUP BY s.batch ORDER BY s.batch
    `);
    return rows.map((r) => ({
      ...r,
      rate:
        Number(r.billed) > 0
          ? Math.round((Number(r.collected) / Number(r.billed)) * 1000) / 10
          : null,
    }));
  }

  async defaulters(): Promise<DefaulterRow[]> {
    const today = dhakaToday();
    const { rows } = await this.db.execute<{
      id: string;
      student_code: string;
      name: string;
      batch: string;
      guardian_phone: string;
      overdue_invoices: number;
      owed: string;
      oldest_due: string;
      days_overdue: number;
    }>(sql`
      SELECT s.id, s.student_code, s.name, s.batch, s.guardian_phone,
        count(*)::int AS overdue_invoices,
        sum(i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2)::text AS owed,
        to_char(min(i.due_date), 'YYYY-MM-DD') AS oldest_due,
        (${today}::date - min(i.due_date))::int AS days_overdue
      FROM invoices i JOIN students s ON s.id = i.student_id
      WHERE i.status = 'overdue'
      GROUP BY s.id ORDER BY sum(i.amount_due + i.late_fee - i.amount_paid) DESC, s.name
    `);
    return rows.map((r) => ({
      id: r.id,
      studentCode: r.student_code,
      name: r.name,
      batch: r.batch,
      guardianPhone: r.guardian_phone,
      overdueInvoices: r.overdue_invoices,
      owed: r.owed,
      oldestDue: r.oldest_due,
      daysOverdue: r.days_overdue,
    }));
  }

  // ---------- full reports, in the background ----------

  /** Returns at once with the job; the same report already being built returns that job. */
  async request(
    user: AuthUser,
    input: {
      kind: ReportKind;
      format: 'csv' | 'pdf';
      from: string;
      to: string;
    },
  ): Promise<JobRow> {
    if (input.from > input.to)
      throw new BadRequestException('"From" must be before "to"');
    const key = `${input.kind}:${input.format}:${input.from}:${input.to}`;
    const running = await this.jobs.active(REPORT_TYPE, key);
    if (running) return running;
    const range =
      input.kind === 'defaulters'
        ? `as of ${dhakaToday()}`
        : input.from === input.to
          ? monthName(monthStart(input.from))
          : `${monthName(monthStart(input.from))} – ${monthName(monthStart(input.to))}`;
    const job = await this.jobs.create({
      type: REPORT_TYPE,
      title: `${REPORT_TITLES[input.kind]} (${input.format.toUpperCase()}), ${range}`,
      unit: 'rows',
      params: { ...input, key },
      link: '/reports',
      createdBy: user.id,
    });
    await this.work.add(
      REPORT_JOB,
      { jobId: job.id, label: job.title },
      { jobId: `report-${job.id}` },
    );
    trace(
      'queue',
      `add work/${REPORT_JOB} jobId=report-${job.id} "${job.title}"`,
    );
    return job;
  }

  async retry(job: JobRow) {
    await this.work.add(
      REPORT_JOB,
      { jobId: job.id, label: job.title },
      { jobId: `report-${job.id}-r${Date.now()}` },
    );
    trace('queue', `add work/${REPORT_JOB} retry of ${job.id}`);
  }

  /** Worker: build the rows (with progress), write the file, store it, finish the job. */
  async generate(jobId: string) {
    const job = await this.jobs.get(jobId);
    if (!job || job.status === 'done') return;
    const p = job.params as {
      kind: ReportKind;
      format: 'csv' | 'pdf';
      from: string;
      to: string;
    };
    await this.jobs.start(jobId);
    const spec = await this.build(jobId, p);
    await this.jobs.progress(jobId, spec.rows.length, spec.rows.length);
    const file = p.format === 'csv' ? toCsv(spec) : await toPdf(spec);
    const fileId = await this.files.put('feepay-reports', file, p.format);
    const name = `${p.kind}-${p.kind === 'defaulters' ? dhakaToday() : p.from === p.to ? p.from : `${p.from}_to_${p.to}`}.${p.format}`;
    await this.jobs.finish(jobId, {
      resultFile: fileId,
      resultName: name,
      result: { rows: spec.rows.length, bytes: file.length },
    });
    this.logger.log(`report ${name}: ${spec.rows.length} rows`);
  }

  private async build(
    jobId: string,
    p: { kind: ReportKind; from: string; to: string },
  ): Promise<TableSpec> {
    if (p.kind === 'income-expense') {
      const rows = await this.monthly(p.from, p.to);
      await this.jobs.progress(jobId, Math.ceil(rows.length / 2), rows.length);
      const total = (k: keyof MonthRow) => sumStr(rows.map((r) => r[k]));
      return {
        title: 'Income vs expense',
        subtitle: `${monthName(monthStart(p.from))} to ${monthName(monthStart(p.to))} · income is fees received minus refunds`,
        columns: [
          { key: 'month', header: 'Month' },
          { key: 'income', header: 'Income (BDT)', align: 'right' },
          { key: 'expenses', header: 'Bills paid (BDT)', align: 'right' },
          { key: 'salaries', header: 'Salaries (BDT)', align: 'right' },
          { key: 'profit', header: 'Profit / loss (BDT)', align: 'right' },
        ],
        rows: rows.map((r) => ({
          ...r,
          month: monthName(monthStart(r.month)),
        })),
        totals: {
          month: 'Total',
          income: total('income'),
          expenses: total('expenses'),
          salaries: total('salaries'),
          profit: total('profit'),
        },
      };
    }
    if (p.kind === 'batch-revenue') {
      const rows = await this.batchRevenue(p.from, p.to);
      return {
        title: 'Batch-wise revenue',
        subtitle: `${monthName(monthStart(p.from))} to ${monthName(monthStart(p.to))} · billed = invoices due in the period`,
        columns: [
          { key: 'batch', header: 'Batch' },
          { key: 'students', header: 'Active students', align: 'right' },
          { key: 'billed', header: 'Billed (BDT)', align: 'right' },
          { key: 'collected', header: 'Collected (BDT)', align: 'right' },
          { key: 'rate', header: 'Collection rate', align: 'right' },
          {
            key: 'outstanding',
            header: 'Outstanding now (BDT)',
            align: 'right',
          },
        ],
        rows: rows.map((r) => ({
          ...r,
          rate: r.rate === null ? '—' : `${r.rate}%`,
        })),
        totals: {
          batch: 'Total',
          students: rows.reduce((t, r) => t + r.students, 0),
          billed: sumStr(rows.map((r) => r.billed)),
          collected: sumStr(rows.map((r) => r.collected)),
          outstanding: sumStr(rows.map((r) => r.outstanding)),
        },
      };
    }
    // Defaulters: can be long, so progress moves in chunks as rows are formatted.
    const all = await this.defaulters();
    const out: Record<string, string | number>[] = [];
    for (let i = 0; i < all.length; i++) {
      const d = all[i];
      out.push({
        code: d.studentCode,
        name: d.name,
        batch: d.batch,
        phone: d.guardianPhone,
        invoices: d.overdueInvoices,
        owed: d.owed,
        oldest: d.oldestDue,
        days: d.daysOverdue,
      });
      if (i % 25 === 24) await this.jobs.progress(jobId, i + 1, all.length);
    }
    return {
      title: 'Defaulters list',
      subtitle: `Students with overdue fees as of ${dhakaToday()} · ${all.length} students, ${bdt(sumStr(all.map((d) => d.owed)))} overdue`,
      columns: [
        { key: 'code', header: 'Code', width: 0.8 },
        { key: 'name', header: 'Name', width: 1.6 },
        { key: 'batch', header: 'Batch', width: 0.6 },
        { key: 'phone', header: 'Guardian phone', width: 1.2 },
        {
          key: 'invoices',
          header: 'Overdue invoices',
          align: 'right',
          width: 0.9,
        },
        { key: 'owed', header: 'Owed (BDT)', align: 'right', width: 1 },
        { key: 'oldest', header: 'Oldest due', width: 1 },
        { key: 'days', header: 'Days overdue', align: 'right', width: 0.8 },
      ],
      rows: out,
      totals: { code: 'Total', owed: sumStr(all.map((d) => d.owed)) },
    };
  }
}

/** Adds money strings exactly (paisa integers). */
export function sumStr(values: string[]): string {
  const paisa = values.reduce((t, v) => {
    const neg = v.startsWith('-');
    const [a, b = ''] = v.replace('-', '').split('.');
    const p = BigInt(a || '0') * 100n + BigInt((b + '00').slice(0, 2));
    return t + (neg ? -p : p);
  }, 0n);
  const neg = paisa < 0n;
  const abs = neg ? -paisa : paisa;
  return `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}
