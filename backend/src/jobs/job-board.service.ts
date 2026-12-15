import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Readable } from 'node:stream';
import type { AuthUser } from '../auth/auth.types';
import { afterCursor, toPage } from '../common/cursor';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobItems, jobs } from '../db/schema';
import { FileStore } from '../imports/file-store';
import { JobRetryRegistry } from './job-retry.registry';
import { canSeeJob, visibleJobs } from './job-visibility';
import { type JobRow, JobsService } from './jobs.service';

export interface JobListQuery {
  cursor?: string;
  limit: number;
  type?: string; // prefix match: "payroll" covers payroll.calculate and payroll.email
  status?: 'queued' | 'running' | 'done' | 'failed' | 'active';
}

/** What the Jobs page and the progress cards read and do, limited to what the user may see. */
@Injectable()
export class JobBoardService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly retries: JobRetryRegistry,
    private readonly files: FileStore,
  ) {}

  /** Cursor-paginated, newest first. status=active means queued or running (the bell). */
  async list(user: AuthUser, q: JobListQuery) {
    const rows = await this.db
      .select()
      .from(jobs)
      .where(
        and(
          visibleJobs(user),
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

  /** One job with its items (first 500) and whether it can be retried. */
  async detail(user: AuthUser, id: string) {
    const job = await this.visible(user, id);
    const items = await this.db
      .select()
      .from(jobItems)
      .where(eq(jobItems.jobId, id))
      .orderBy(jobItems.label)
      .limit(500);
    return { ...job, items, canRetry: !!this.retries.get(job.type) };
  }

  /** Re-runs only the failed items (or the whole job when it has none). */
  async retry(user: AuthUser, id: string) {
    const job = await this.visible(user, id);
    if (job.status !== 'failed')
      throw new BadRequestException('Only a failed job can be retried');
    const handler = this.retries.get(job.type);
    if (!handler) throw new BadRequestException('This job cannot be retried');
    const refs = await this.jobs.resetFailed(id);
    if (!refs.length) await this.jobs.requeue(id);
    await handler(job, refs);
    return this.jobs.get(id);
  }

  /** The job's result file (report CSV/PDF), as a stream with its name and type. */
  async resultFile(
    user: AuthUser,
    id: string,
  ): Promise<{ name: string; type: string; stream: Readable }> {
    const job = await this.visible(user, id);
    if (!job.resultFile) throw new NotFoundException('This job has no file');
    const name = job.resultName ?? 'download';
    return {
      name,
      type: name.endsWith('.pdf')
        ? 'application/pdf'
        : 'text/csv; charset=utf-8',
      stream: await this.files.open(job.resultFile),
    };
  }

  /** The job, or 404 when it doesn't exist or isn't the user's to see. */
  private async visible(user: AuthUser, id: string): Promise<JobRow> {
    const job = await this.jobs.get(id);
    if (!job || !canSeeJob(user, job))
      throw new NotFoundException('Job not found');
    return job;
  }
}
