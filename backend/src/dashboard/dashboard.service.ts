import { dhakaMonthStart } from '../common/dates';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { RedisService } from '../redis/redis.service';

export interface DashboardTotals {
  scope: string;
  activeStudents: number;
  invoicedThisMonth: string;
  collectedThisMonth: string;
  outstanding: string;
  overdueInvoices: number;
  computedAt: string; // same value on a cache hit, so tests and the UI can see the cache
}

const TTL_SECONDS = 5 * 60;
/** dashboard:A:2026-12 — the month is part of the key, so a new month never reads last month's totals. */
const key = (scope: string, monthStart: string) =>
  `dashboard:${scope}:${monthStart.slice(0, 7)}`;

/**
 * Cache-aside in Redis with a 5 minute TTL, shared by every API instance (D-033).
 * Writers delete the keys after their transaction commits; deleting before commit
 * lets a parallel reader cache the old totals again.
 */
@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cache: RedisService,
  ) {}

  /** This Dhaka month's totals for a batch (null = every batch). */
  totalsThisMonth(batch: string | null) {
    return this.totals(batch, dhakaMonthStart());
  }

  /** The 6-month trend ending this Dhaka month. */
  chartsThisMonth(batch: string | null) {
    return this.charts(batch, dhakaMonthStart());
  }

  async totals(
    batch: string | null,
    monthStart: string,
  ): Promise<DashboardTotals> {
    const scope = batch ?? 'all';
    const cached = await this.cache.getJson<DashboardTotals>(
      key(scope, monthStart),
    );
    if (cached) {
      this.logger.log(`dashboard ${scope}: cache HIT`);
      return cached;
    }

    this.logger.log(
      `dashboard ${scope}: cache MISS, computing from PostgreSQL`,
    );
    const batchFilter = batch === null ? sql`TRUE` : sql`s.batch = ${batch}`;
    const { rows } = await this.db.execute<{
      active_students: number;
      invoiced: string;
      collected: string;
      outstanding: string;
      overdue: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM students s WHERE s.status = 'active' AND ${batchFilter}) AS active_students,
        (SELECT coalesce(sum(i.amount_due + i.late_fee), 0)::numeric(12,2)::text
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE i.period = ${monthStart}::date AND ${batchFilter}) AS invoiced,
        (SELECT coalesce(sum(i.amount_paid), 0)::numeric(12,2)::text
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE i.period = ${monthStart}::date AND ${batchFilter}) AS collected,
        (SELECT coalesce(sum(i.amount_due + i.late_fee - i.amount_paid), 0)::numeric(12,2)::text
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE i.status <> 'paid' AND ${batchFilter}) AS outstanding,
        (SELECT count(*)::int
           FROM invoices i JOIN students s ON s.id = i.student_id
           WHERE i.status = 'overdue' AND ${batchFilter}) AS overdue
    `);
    const r = rows[0];
    const totals: DashboardTotals = {
      scope,
      activeStudents: r.active_students,
      invoicedThisMonth: r.invoiced,
      collectedThisMonth: r.collected,
      outstanding: r.outstanding,
      overdueInvoices: r.overdue,
      computedAt: new Date().toISOString(),
    };
    await this.cache.setJson(key(scope, monthStart), totals, TTL_SECONDS);
    return totals;
  }

  // Chart data, computed fresh each time: small grouped queries on indexed columns.
  // Months are Dhaka months.
  async charts(batch: string | null, monthStart: string) {
    const batchFilter = batch === null ? sql`TRUE` : sql`s.batch = ${batch}`;
    const [months, statuses, feeTypes] = await Promise.all([
      this.db.execute<{
        month: string;
        invoiced: string;
        collected: string;
      }>(sql`
        WITH m AS (
          SELECT generate_series(${monthStart}::date - interval '5 months', ${monthStart}::date, interval '1 month')::date AS month
        )
        SELECT to_char(m.month, 'YYYY-MM-DD') AS month,
          (SELECT coalesce(sum(i.amount_due + i.late_fee), 0)::numeric(12,2)::text
             FROM invoices i JOIN students s ON s.id = i.student_id
             WHERE i.period = m.month AND ${batchFilter}) AS invoiced,
          -- Net fee cash (payments − refunds, voids excluded): the fee_cash view.
          (SELECT coalesce(sum(c.amount), 0)::numeric(12,2)::text
             FROM fee_cash c JOIN students s ON s.id = c.student_id
             WHERE date_trunc('month', c.at AT TIME ZONE 'Asia/Dhaka')::date = m.month
               AND ${batchFilter}) AS collected
        FROM m ORDER BY m.month
      `),
      this.db.execute<{ status: string; count: number }>(sql`
        SELECT i.status::text AS status, count(*)::int AS count
        FROM invoices i JOIN students s ON s.id = i.student_id
        WHERE ${batchFilter} GROUP BY i.status
      `),
      this.db.execute<{
        fee_type: string;
        outstanding: string;
        count: number;
      }>(sql`
        SELECT i.fee_type::text AS fee_type,
          sum(i.amount_due + i.late_fee - i.amount_paid)::numeric(12,2)::text AS outstanding,
          count(*)::int AS count
        FROM invoices i JOIN students s ON s.id = i.student_id
        WHERE i.status <> 'paid' AND ${batchFilter}
        GROUP BY i.fee_type ORDER BY 2 DESC
      `),
    ]);
    return {
      months: months.rows,
      statuses: statuses.rows,
      feeTypes: feeTypes.rows.map((r) => ({
        feeType: r.fee_type,
        outstanding: r.outstanding,
        count: r.count,
      })),
    };
  }

  /** After a payment: the student's batch, the admin "all" view and the reports are stale. */
  async invalidate(batch: string) {
    await Promise.all([
      this.cache.delPattern(`dashboard:${batch}:*`),
      this.cache.delPattern('dashboard:all:*'),
      this.cache.delPattern('report:*'),
    ]);
    this.logger.log(`dashboard cache deleted for ${batch} and all`);
  }

  /** After invoice generation or an expense change (touches every batch). */
  async invalidateAll() {
    await Promise.all([
      this.cache.delPattern('dashboard:*'),
      this.cache.delPattern('report:*'),
    ]);
    this.logger.log('dashboard and report caches cleared');
  }
}
