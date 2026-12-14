import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { trace } from '../common/trace';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobItems, jobs, notifications } from '../db/schema';
import type { Tx } from '../payments/ledger.writer';
import { RedisService } from '../redis/redis.module';

export type JobRow = typeof jobs.$inferSelect;
export const JOB_EVENTS = 'jobs:events';

export interface NewJob {
  type: string;
  title: string;
  unit?: string;
  params?: Record<string, unknown>;
  link?: string;
  createdBy: string | null;
  items?: { ref: string; label: string }[];
}

/**
 * The one pattern for long work (D-032): a `jobs` row the UI can watch, optional
 * `job_items` for each piece, progress pushed over Redis pub/sub (→ SSE), and a
 * notification for the bell when it ends. Used by the api (create) and the worker.
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
  ) {}

  async create(input: NewJob, tx: Tx | Db = this.db): Promise<JobRow> {
    const [job] = await tx
      .insert(jobs)
      .values({
        type: input.type,
        title: input.title,
        unit: input.unit ?? 'items',
        params: input.params ?? {},
        link: input.link,
        createdBy: input.createdBy,
        total: input.items?.length ?? 0,
      })
      .returning();
    if (input.items?.length) {
      await tx
        .insert(jobItems)
        .values(input.items.map((i) => ({ jobId: job.id, ...i })));
    }
    trace(
      'job',
      `created "${job.title}" id=${job.id} type=${job.type} items=${input.items?.length ?? 0} → status queued`,
    );
    await this.emit(job);
    return job;
  }

  /** A queued or running job of this type (and key), so the UI can't start a second. */
  async active(type: string, key?: string): Promise<JobRow | null> {
    const [row] = await this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.type, type),
          inArray(jobs.status, ['queued', 'running']),
          key ? sql`${jobs.params}->>'key' = ${key}` : undefined,
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async get(id: string): Promise<JobRow | null> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.id, id));
    return row ?? null;
  }

  async start(id: string, total?: number) {
    await this.update(id, {
      status: 'running',
      startedAt: new Date(),
      error: null,
      ...(total !== undefined ? { total } : {}),
    });
  }

  /** For jobs without items (reports): "processed of total". */
  async progress(id: string, processed: number, total: number) {
    await this.update(id, {
      processed,
      total,
      progress:
        total > 0 ? Math.min(99, Math.floor((processed / total) * 100)) : 0,
    });
  }

  /** Adds items to an existing job (e.g. the reminder run learns its list later). */
  async addItems(id: string, items: { ref: string; label: string }[]) {
    if (!items.length) return;
    await this.db
      .insert(jobItems)
      .values(items.map((i) => ({ jobId: id, ...i })))
      .onConflictDoNothing();
    await this.recount(id);
  }

  /** One piece finished. Recounts, and closes the job once every piece is done or failed. */
  async item(id: string, ref: string, ok: boolean, error?: string) {
    await this.db
      .update(jobItems)
      .set({
        status: ok ? 'done' : 'failed',
        error: ok ? null : (error ?? 'Failed').slice(0, 500),
        attempts: sql`${jobItems.attempts} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(jobItems.jobId, id), eq(jobItems.ref, ref)));
    await this.recount(id);
  }

  /** Recomputes the counters from job_items (never drifts, even with retries). */
  async recount(id: string, closeWhenComplete = true) {
    const { rows } = await this.db.execute<{
      total: number;
      done: number;
      failed: number;
    }>(sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'done')::int AS done,
             count(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM job_items WHERE job_id = ${id}
    `);
    const { total, done, failed } = rows[0];
    const handled = done + failed;
    const complete = total > 0 && handled === total;
    const job = await this.get(id);
    if (!job) return;
    await this.update(id, {
      total,
      processed: done,
      failed,
      progress: total ? Math.floor((handled / total) * 100) : 0,
      ...(complete && closeWhenComplete
        ? failed > 0
          ? {
              status: 'failed' as const,
              finishedAt: new Date(),
              error: `${failed} of ${total} ${job.unit} failed. Fix the cause, then retry the failed ones.`,
            }
          : { status: 'done' as const, finishedAt: new Date(), error: null }
        : {}),
    });
    if (complete && closeWhenComplete) await this.notifyEnd(id);
  }

  async finish(
    id: string,
    out: { result?: unknown; resultFile?: string; resultName?: string } = {},
  ) {
    await this.update(id, {
      status: 'done',
      progress: 100,
      finishedAt: new Date(),
      error: null,
      result: out.result ?? null,
      resultFile: out.resultFile ?? null,
      resultName: out.resultName ?? null,
    });
    await this.notifyEnd(id);
  }

  async fail(id: string, error: string) {
    await this.update(id, {
      status: 'failed',
      finishedAt: new Date(),
      error: error.slice(0, 1000),
    });
    await this.notifyEnd(id);
  }

  /** Sets failed items back to pending and the job to running; returns their refs. */
  async resetFailed(id: string): Promise<string[]> {
    const rows = await this.db
      .update(jobItems)
      .set({ status: 'pending', error: null, updatedAt: new Date() })
      .where(and(eq(jobItems.jobId, id), eq(jobItems.status, 'failed')))
      .returning({ ref: jobItems.ref });
    trace(
      'job',
      `retry failed items of ${id}: ${rows.length} reset to pending`,
    );
    if (rows.length) {
      await this.update(id, {
        status: 'running',
        finishedAt: null,
        error: null,
      });
      await this.recount(id, false);
    }
    return rows.map((r) => r.ref);
  }

  /** A job without items (a report) goes back to the queue as a whole. */
  async requeue(id: string) {
    await this.update(id, {
      status: 'queued',
      progress: 0,
      processed: 0,
      error: null,
      finishedAt: null,
    });
  }

  private async update(id: string, set: Partial<typeof jobs.$inferInsert>) {
    const [row] = await this.db
      .update(jobs)
      .set(set)
      .where(eq(jobs.id, id))
      .returning();
    if (row) await this.emit(row);
  }

  private async emit(job: JobRow) {
    if (job.status !== 'queued')
      trace(
        'job',
        `"${job.title}" ${job.status} ${job.processed}/${job.total} ${job.unit}${job.failed ? `, ${job.failed} failed` : ''} (${job.progress}%)${job.error && job.status === 'failed' ? ` — ${job.error}` : ''}`,
      );
    await this.redis.publish(JOB_EVENTS, { kind: 'job', job });
  }

  private async notifyEnd(id: string) {
    const job = await this.get(id);
    if (!job || (job.status !== 'done' && job.status !== 'failed')) return;
    const ok = job.status === 'done';
    const [n] = await this.db
      .insert(notifications)
      .values({
        userId: job.createdBy, // null (scheduler) = every admin
        kind: ok ? 'job.done' : 'job.failed',
        title: ok ? `${job.title}: done` : `${job.title}: failed`,
        body: ok
          ? job.total
            ? `${job.processed} of ${job.total} ${job.unit} done.`
            : 'Ready.'
          : job.error,
        link: job.link ?? `/jobs?job=${job.id}`,
        dedupeKey: `job-${job.id}-${job.status}-${job.finishedAt?.getTime() ?? 0}`,
      })
      .onConflictDoNothing()
      .returning();
    if (n)
      await this.redis.publish(JOB_EVENTS, {
        kind: 'notification',
        notification: n,
      });
    this.logger.log(`job ${job.type} ${job.id} ${job.status}`);
  }
}

/** Shared by the api and the worker (both import CoreModule). */
@Global()
@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsCoreModule {}
