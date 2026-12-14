import { InjectQueue } from '@nestjs/bullmq';
import { trace } from '../common/trace';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { desc, eq } from 'drizzle-orm';
import { actorName, AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { importJobs } from '../db/schema';
import { IMPORTS_QUEUE } from '../queue/queue.config';
import { checkCsvStart, MAX_FILE_BYTES } from './csv-format';
import { FileStore } from './file-store';

@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly files: FileStore,
    @InjectQueue(IMPORTS_QUEUE) private readonly queue: Queue,
    private readonly audit: AuditService,
  ) {}

  signUpload() {
    return this.files.signUpload();
  }

  // We save the import_jobs row before adding the job, so if the API crashes in between,
  // the worker's start-up reconcile still finds the row and adds it.
  async create(user: AuthUser, fileId: string) {
    const size = await this.files.size(fileId);
    if (size === null) throw new BadRequestException('Uploaded file not found');
    if (size > MAX_FILE_BYTES) {
      await this.files.remove(fileId);
      throw new BadRequestException('File too large: the limit is 5 MB');
    }
    const problem = await checkCsvStart(await this.files.open(fileId));
    if (problem) {
      await this.files.remove(fileId);
      throw new BadRequestException(problem);
    }

    const [row] = await this.db
      .insert(importJobs)
      .values({ fileId, createdBy: user.id })
      .returning({ id: importJobs.id, status: importJobs.status });
    this.logger.log(`import ${row.id} saved as queued (${size} bytes)`);

    try {
      // Payload is only the id. The jobId makes a second add a no-op while the job exists.
      await this.queue.add(
        'import-students',
        { importJobId: row.id },
        { jobId: `import-${row.id}` },
      );
      trace(
        'queue',
        `add imports/import-students jobId=import-${row.id} (${size} bytes)`,
      );
    } catch (err) {
      await this.db
        .update(importJobs)
        .set({
          status: 'failed',
          error: 'queue unavailable, please upload again',
          finishedAt: new Date(),
        })
        .where(eq(importJobs.id, row.id));
      this.logger.error(
        `import ${row.id}: Redis unavailable: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Queue unavailable, please upload again',
      );
    }
    await this.audit.record({
      actor: user,
      action: 'import.started',
      targetId: row.id,
      message: `${actorName(user)} uploaded a student list (${Math.max(1, Math.round(size / 1024))} KB) and started an import`,
    });
    return row;
  }

  async get(id: string) {
    const [row] = await this.db
      .select()
      .from(importJobs)
      .where(eq(importJobs.id, id));
    if (!row) throw new NotFoundException('Import not found');
    return row;
  }

  list() {
    return this.db
      .select()
      .from(importJobs)
      .orderBy(desc(importJobs.createdAt))
      .limit(20);
  }
}
