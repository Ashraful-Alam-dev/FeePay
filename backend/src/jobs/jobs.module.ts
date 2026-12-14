import { getQueueToken } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import {
  BadRequestException,
  Controller,
  Get,
  Global,
  HttpCode,
  Inject,
  Injectable,
  MessageEvent,
  Module,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  Sse,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { filter, map, Observable, Subject } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { afterCursor, toPage } from '../common/cursor';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobItems, jobs, notifications } from '../db/schema';
import { FileStore } from '../imports/file-store';
import { ALL_QUEUES, registerQueues } from '../queue/queue.config';
import { RedisService } from '../redis/redis.module';
import { JOB_EVENTS, JobRow, JobsService } from './jobs.service';

type RetryHandler = (job: JobRow, refs: string[]) => Promise<void>;

/**
 * Each feature registers how to re-run its failed items ("Retry failed items").
 * A job type without a handler can't be retried from the UI.
 */
@Injectable()
export class JobRetryRegistry {
  private readonly handlers = new Map<string, RetryHandler>();
  register(type: string, fn: RetryHandler) {
    this.handlers.set(type, fn);
  }
  get(type: string) {
    return this.handlers.get(type);
  }
}

/**
 * One Redis subscriber per api process, fanned out to every open SSE stream.
 * The worker publishes on `jobs:events` whenever a job or notification changes.
 */
@Injectable()
export class JobEvents implements OnModuleInit, OnModuleDestroy {
  readonly stream = new Subject<
    | { kind: 'job'; job: JobRow }
    | { kind: 'notification'; notification: typeof notifications.$inferSelect }
  >();
  private sub?: Redis;

  constructor(private readonly redis: RedisService) {}

  async onModuleInit() {
    this.sub = this.redis.subscriber();
    this.sub.on('message', (_channel, raw: string) => {
      try {
        this.stream.next(JSON.parse(raw));
      } catch {
        /* ignore a malformed message */
      }
    });
    await this.sub.subscribe(this.redis.key(JOB_EVENTS)).catch(() => undefined);
    trace('redis', `SUBSCRIBE ${JOB_EVENTS} (job progress → SSE streams)`);
  }

  async onModuleDestroy() {
    this.stream.complete();
    await this.sub?.quit().catch(() => undefined);
  }
}

class ListJobsQuery {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @IsString()
  type?: string; // prefix match: "payroll" covers payroll.calculate and payroll.email

  @IsOptional()
  @IsIn(['queued', 'running', 'done', 'failed', 'active'])
  status?: 'queued' | 'running' | 'done' | 'failed' | 'active';
}

/** Admin sees every job; staff only the ones they started. */
const visible = (user: AuthUser) =>
  user.role === 'admin' ? undefined : eq(jobs.createdBy, user.id);
const canSee = (user: AuthUser, job: JobRow) =>
  user.role === 'admin' || job.createdBy === user.id;
const forUser = (user: AuthUser) =>
  user.role === 'admin'
    ? or(isNull(notifications.userId), eq(notifications.userId, user.id))
    : eq(notifications.userId, user.id);

@Controller()
class JobsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobsService: JobsService,
    private readonly events: JobEvents,
    private readonly retries: JobRetryRegistry,
    private readonly files: FileStore,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Cursor-paginated, newest first. status=active means queued or running (the bell). */
  @Get('jobs')
  async list(@CurrentUser() user: AuthUser, @Query() q: ListJobsQuery) {
    const rows = await this.db
      .select()
      .from(jobs)
      .where(
        and(
          visible(user),
          q.type ? sql`${jobs.type} LIKE ${q.type + '%'}` : undefined,
          q.status === 'active'
            ? inArray(jobs.status, ['queued', 'running'])
            : q.status
              ? eq(jobs.status, q.status)
              : undefined,
          afterCursor(jobs.createdAt, jobs.id, q.cursor),
        ),
      )
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(q.limit + 1);
    return toPage(rows, q.limit, (r) => r.createdAt);
  }

  @Get('jobs/:id')
  async get(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const job = await this.jobsService.get(id);
    if (!job || !canSee(user, job))
      throw new NotFoundException('Job not found');
    const items = await this.db
      .select()
      .from(jobItems)
      .where(eq(jobItems.jobId, id))
      .orderBy(jobItems.label)
      .limit(500);
    return { ...job, items, canRetry: !!this.retries.get(job.type) };
  }

  /** Re-runs only the failed items (or the whole job when it has none). */
  @Post('jobs/:id/retry')
  @HttpCode(202)
  async retry(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const job = await this.jobsService.get(id);
    if (!job || !canSee(user, job))
      throw new NotFoundException('Job not found');
    if (job.status !== 'failed')
      throw new BadRequestException('Only a failed job can be retried');
    const handler = this.retries.get(job.type);
    if (!handler) throw new BadRequestException('This job cannot be retried');
    const refs = await this.jobsService.resetFailed(id);
    if (!refs.length) await this.jobsService.requeue(id);
    await handler(job, refs);
    return this.jobsService.get(id);
  }

  /** Streams the result file (report CSV/PDF, payslip archive). */
  @Get('jobs/:id/download')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const job = await this.jobsService.get(id);
    if (!job || !canSee(user, job))
      throw new NotFoundException('Job not found');
    if (!job.resultFile) throw new NotFoundException('This job has no file');
    const name = job.resultName ?? 'download';
    res.setHeader(
      'Content-Type',
      name.endsWith('.pdf') ? 'application/pdf' : 'text/csv; charset=utf-8',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    (await this.files.open(job.resultFile)).pipe(res);
  }

  /**
   * Live updates (Server-Sent Events). The browser falls back to polling GET /jobs
   * every 2 s if the stream drops. A comment line every 25 s keeps proxies from
   * closing an idle connection.
   */
  @Sse('jobs/events')
  events$(@CurrentUser() user: AuthUser): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      trace('sse', `${user.email} opened the job event stream`);
      const live = this.events.stream
        .pipe(
          filter((e) =>
            e.kind === 'job'
              ? canSee(user, e.job)
              : user.role === 'admin'
                ? e.notification.userId === null ||
                  e.notification.userId === user.id
                : e.notification.userId === user.id,
          ),
          map((e) => ({ type: e.kind, data: e }) as MessageEvent),
        )
        .subscribe(subscriber);
      const ping = setInterval(
        () => subscriber.next({ type: 'ping', data: '' } as MessageEvent),
        25_000,
      );
      return () => {
        trace('sse', `${user.email} closed the job event stream`);
        clearInterval(ping);
        live.unsubscribe();
      };
    });
  }

  // ---------- notifications (the bell) ----------

  @Get('notifications')
  async notifications(@CurrentUser() user: AuthUser) {
    const [items, unread] = await Promise.all([
      this.db
        .select()
        .from(notifications)
        .where(forUser(user))
        .orderBy(desc(notifications.createdAt))
        .limit(20),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(forUser(user), isNull(notifications.readAt))),
    ]);
    return { items, unread: unread[0].n };
  }

  @Post('notifications/read')
  @HttpCode(204)
  async readAll(@CurrentUser() user: AuthUser) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(forUser(user), isNull(notifications.readAt)));
  }

  // ---------- the queue page (admin) ----------

  /** What is in each BullMQ queue right now, with attempts and errors. */
  @Roles('admin')
  @Get('queues')
  async queues() {
    return Promise.all(
      ALL_QUEUES.map(async (name) => {
        const queue = this.moduleRef.get<Queue>(getQueueToken(name), {
          strict: false,
        });
        const [counts, paused, recent] = await Promise.all([
          queue.getJobCounts(
            'waiting',
            'active',
            'delayed',
            'prioritized',
            'completed',
            'failed',
          ),
          queue.isPaused(),
          queue.getJobs(
            [
              'active',
              'waiting',
              'prioritized',
              'delayed',
              'failed',
              'completed',
            ],
            0,
            24,
          ),
        ]);
        const jobsOut = await Promise.all(
          recent.filter(Boolean).map(async (j) => ({
            id: j.id,
            name: j.name,
            state: await j.getState(),
            attemptsMade: j.attemptsMade,
            attempts: j.opts.attempts ?? 1,
            addedAt: j.timestamp,
            runAt: j.timestamp + (j.opts.delay ?? 0),
            processedOn: j.processedOn ?? null,
            finishedOn: j.finishedOn ?? null,
            failedReason: j.failedReason || null,
            label: describe(j.data as Record<string, unknown>),
          })),
        );
        jobsOut.sort(
          (a, b) => (b.processedOn ?? b.addedAt) - (a.processedOn ?? a.addedAt),
        );
        return { name, paused, counts, jobs: jobsOut };
      }),
    );
  }
}

/** A short human label from a BullMQ payload ("Rafi Ahmed", "2026-12"). */
function describe(data: Record<string, unknown>): string {
  for (const k of ['label', 'name', 'period', 'month', 'today', 'fileId']) {
    if (typeof data?.[k] === 'string') return data[k];
  }
  return '';
}

@Global()
@Module({
  imports: [registerQueues()],
  controllers: [JobsController],
  providers: [JobEvents, JobRetryRegistry],
  exports: [JobRetryRegistry],
})
export class JobsModule {}
