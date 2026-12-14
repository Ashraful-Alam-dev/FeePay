import { Inject, Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { parse } from 'csv-parse';
import { eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { feePlans, importJobs, users } from '../db/schema';
import { CSV_HEADER } from './csv-format';
import { FileStore } from './file-store';

const BATCH_SIZE = 500;
const MAX_ERRORS_KEPT = 100;

type Row = Record<(typeof CSV_HEADER)[number], string>;
interface RowError {
  line: number;
  studentCode: string;
  error: string;
}

/**
 * The import-students job body. Safe to run twice (retry, crash, re-added job): a `done`
 * import is skipped, students are upserted by student_code, and counters restart at 0.
 * The CSV is streamed and we await the DB every 500 rows, so BullMQ can renew the lock.
 */
@Injectable()
export class ImportRunner {
  private readonly logger = new Logger(ImportRunner.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly files: FileStore,
    private readonly audit: AuditService,
  ) {}

  async run(
    importJobId: string,
  ): Promise<{ processed: number; failed: number }> {
    const [job] = await this.db
      .select()
      .from(importJobs)
      .where(eq(importJobs.id, importJobId));
    if (!job)
      throw new UnrecoverableError(`import ${importJobId} does not exist`); // no retry can fix it
    if (job.status === 'done') {
      this.logger.log(`import ${importJobId} already done, skipping`);
      return { processed: job.processedRows, failed: job.failedRows };
    }

    await this.db
      .update(importJobs)
      .set({
        status: 'processing',
        processedRows: 0,
        failedRows: 0,
        errors: [],
        error: null,
      })
      .where(eq(importJobs.id, importJobId));

    const plans = new Map(
      (
        await this.db
          .select({ id: feePlans.id, name: feePlans.name })
          .from(feePlans)
      ).flatMap((p) => {
        const name = p.name.toLowerCase();
        // "Monthly Standard" is also accepted as plain "Standard" (how the app shows it).
        const short = name.replace(/^monthly\s+/, '');
        return short === name
          ? [[name, p.id] as const]
          : [[name, p.id] as const, [short, p.id] as const];
      }),
    );

    // A staff member's list may only hold their own batch (null = no limit).
    const [uploader] = job.createdBy
      ? await this.db
          .select({ role: users.role, batch: users.batch })
          .from(users)
          .where(eq(users.id, job.createdBy))
      : [];
    const onlyBatch = uploader?.role === 'staff' ? uploader.batch : null;

    let stream;
    try {
      stream = await this.files.open(job.fileId);
    } catch (err) {
      throw new UnrecoverableError(`file missing: ${(err as Error).message}`);
    }
    const parser = stream.pipe(
      parse({
        columns: (h: string[]) => h.map((c) => c.trim().toLowerCase()),
        bom: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
      }),
    );

    let processed = 0;
    let failed = 0;
    const errors: RowError[] = [];
    let batch: { line: number; row: Row }[] = [];
    let line = 1; // header is line 1

    const flush = async () => {
      if (batch.length === 0) return;
      const { valid, invalid } = this.validate(batch, plans, onlyBatch);
      if (valid.length > 0) {
        await this.db.execute(sql`
          INSERT INTO students (student_code, name, batch, guardian_phone, fee_plan_id)
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(valid)}::jsonb)
            AS r(student_code text, name text, batch text, guardian_phone text, fee_plan_id uuid)
          ON CONFLICT (student_code) DO UPDATE
            SET name = EXCLUDED.name, batch = EXCLUDED.batch,
                guardian_phone = EXCLUDED.guardian_phone, fee_plan_id = EXCLUDED.fee_plan_id
            WHERE ${onlyBatch}::text IS NULL OR students.batch = ${onlyBatch}
        `);
      }
      processed += batch.length;
      failed += invalid.length;
      for (const e of invalid)
        if (errors.length < MAX_ERRORS_KEPT) errors.push(e);
      batch = [];
      // Progress lives in PostgreSQL; the /jobs page polls it.
      await this.db
        .update(importJobs)
        .set({ processedRows: processed, failedRows: failed, errors })
        .where(eq(importJobs.id, importJobId));
      this.logger.log(
        `import ${importJobId}: ${processed} rows processed, ${failed} failed`,
      );
    };

    for await (const record of parser) {
      line += 1;
      batch.push({ line, row: record as Row });
      if (batch.length >= BATCH_SIZE) await flush();
    }
    await flush();

    await this.db
      .update(importJobs)
      .set({ status: 'done', totalRows: processed, finishedAt: new Date() })
      .where(eq(importJobs.id, importJobId));
    this.logger.log(
      `import ${importJobId}: done (${processed} rows, ${failed} failed)`,
    );
    await this.audit.record({
      actor: 'system',
      action: 'import.done',
      targetId: importJobId,
      message: `Student import finished: ${processed - failed} students added or updated${failed ? `, ${failed} rows skipped because of errors` : ''}`,
    });
    return { processed, failed };
  }

  private validate(
    batch: { line: number; row: Row }[],
    plans: Map<string, string>,
    onlyBatch: string | null = null,
  ) {
    const byCode = new Map<
      string,
      {
        student_code: string;
        name: string;
        batch: string;
        guardian_phone: string;
        fee_plan_id: string;
      }
    >();
    const invalid: RowError[] = [];
    for (const { line, row } of batch) {
      const code = row.student_code ?? '';
      const problem = !/^[A-Za-z0-9-]{1,20}$/.test(code)
        ? 'student_code must be 1-20 letters, digits or -'
        : !row.name || row.name.length > 100
          ? 'name is required (max 100 characters)'
          : !/^[A-Za-z0-9]{1,10}$/.test(row.batch ?? '')
            ? 'batch must be 1-10 letters or digits'
            : onlyBatch && row.batch !== onlyBatch
              ? `batch must be ${onlyBatch} (your batch)`
              : !/^01\d{9}$/.test(row.guardian_phone ?? '')
                ? 'guardian_phone must look like 01XXXXXXXXX'
                : !plans.has((row.fee_plan ?? '').toLowerCase())
                  ? `unknown fee_plan "${row.fee_plan ?? ''}"`
                  : byCode.has(code)
                    ? 'duplicate student_code in the same file'
                    : null;
      if (problem) {
        invalid.push({ line, studentCode: code, error: problem });
        continue;
      }
      byCode.set(code, {
        student_code: code,
        name: row.name,
        batch: row.batch,
        guardian_phone: row.guardian_phone,
        fee_plan_id: plans.get(row.fee_plan.toLowerCase())!,
      });
    }
    return { valid: [...byCode.values()], invalid };
  }

  /** Called after the last retry failed: the import is never left silently "processing". */
  async markFailed(importJobId: string, message: string) {
    await this.db
      .update(importJobs)
      .set({ status: 'failed', error: message, finishedAt: new Date() })
      .where(eq(importJobs.id, importJobId));
    // Library errors are not for people; show those as a general sentence.
    const readable =
      message.length < 150 && !/error|exception|econn|\{/i.test(message);
    await this.audit.record({
      actor: 'system',
      action: 'import.failed',
      outcome: 'failed',
      targetId: importJobId,
      message: `Student import failed: ${readable ? message : 'the file could not be processed. Please upload it again.'}`,
    });
  }
}
