import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, isNotNull, like, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobItems, jobs, notifications } from '../db/schema';
import { FileStore } from '../imports/file-store';

const DAY = 86_400_000;
/** Generated report files are temporary: regenerate them any time (D-036). */
export const REPORT_FILE_DAYS = 7;
/** Finished jobs (not money records) are kept a month for the activity list. */
export const JOB_KEEP_DAYS = 30;

/**
 * The weekly cleanup. Never touches money records (payments, expenses, payroll,
 * payslip PDFs): only report files, old finished job rows and read notifications.
 */
@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly files: FileStore,
  ) {}

  async run(today: string): Promise<number> {
    const now = Date.parse(`${today}T00:00:00+06:00`);
    let removed = 0;

    // 1. Expired report files: delete the file, keep the job row (it says "expired").
    const expired = await this.db
      .select({ id: jobs.id, file: jobs.resultFile })
      .from(jobs)
      .where(
        and(
          like(jobs.type, 'report.%'),
          isNotNull(jobs.resultFile),
          lt(jobs.finishedAt, new Date(now - REPORT_FILE_DAYS * DAY)),
        ),
      );
    for (const j of expired) {
      await this.files
        .remove(j.file!)
        .catch((err: Error) =>
          this.logger.warn(`could not remove ${j.file}: ${err.message}`),
        );
      await this.db
        .update(jobs)
        .set({
          resultFile: null,
          result: sql`coalesce(${jobs.result}, '{}'::jsonb) || '{"expired": true}'::jsonb`,
        })
        .where(eq(jobs.id, j.id));
      removed++;
    }

    // 2. Old finished jobs and their items.
    const old = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.status, 'done'),
          lt(jobs.finishedAt, new Date(now - JOB_KEEP_DAYS * DAY)),
          sql`${jobs.resultFile} IS NULL`,
        ),
      );
    if (old.length) {
      const ids = old.map((o) => o.id);
      await this.db.delete(jobItems).where(inArray(jobItems.jobId, ids));
      await this.db.delete(jobs).where(inArray(jobs.id, ids));
      removed += ids.length;
    }

    // 3. Read notifications older than a month.
    const n = await this.db
      .delete(notifications)
      .where(
        and(
          isNotNull(notifications.readAt),
          lt(notifications.createdAt, new Date(now - JOB_KEEP_DAYS * DAY)),
        ),
      )
      .returning({ id: notifications.id });
    removed += n.length;

    this.logger.log(
      `cleanup ${today}: ${expired.length} report files, ${old.length} jobs, ${n.length} notifications`,
    );
    return removed;
  }
}
