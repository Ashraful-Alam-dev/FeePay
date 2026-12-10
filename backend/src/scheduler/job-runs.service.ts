import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobRuns } from '../db/schema';

/**
 * One job_runs row per ATTEMPT of a scheduled job: 'running' when it starts,
 * then 'done' (with rows affected) or 'failed' (with the error).
 * A final failure is therefore never silent: it is a 'failed' row on the /jobs page.
 */
@Injectable()
export class JobRunsService {
  private readonly logger = new Logger(JobRunsService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  async track(
    name: string,
    runKey: string,
    attempt: number,
    work: () => Promise<number>,
  ): Promise<number> {
    const [run] = await this.db
      .insert(jobRuns)
      .values({ name, runKey, attempt })
      .returning({ id: jobRuns.id });
    try {
      const rowsAffected = await work();
      await this.db
        .update(jobRuns)
        .set({ status: 'done', rowsAffected, finishedAt: new Date() })
        .where(eq(jobRuns.id, run.id));
      return rowsAffected;
    } catch (err) {
      const message = (err as Error).message;
      await this.db
        .update(jobRuns)
        .set({
          status: 'failed',
          error: message.slice(0, 1000),
          finishedAt: new Date(),
        })
        .where(eq(jobRuns.id, run.id));
      this.logger.warn(`${runKey} attempt ${attempt} failed: ${message}`);
      throw err;
    }
  }
}
