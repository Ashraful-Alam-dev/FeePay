import { AuditService } from '../src/audit/audit.service';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { importJobs, students } from '../src/db/schema';
import { ImportRunner } from '../src/imports/import.runner';
import { IMPORTS_QUEUE } from '../src/queue/queue.config';
import {
  createTestApp,
  createTestWorker,
  login,
  memoryFiles,
  resetDb,
  resetQueues,
  seedBasics,
} from './helpers';

const HEADER = 'student_code,name,batch,guardian_phone,fee_plan';
const GOOD_CSV = [
  HEADER,
  'S-1,Rafi Ahmed,A,01711111111,Monthly Standard',
  'S-2,Nusrat Islam,B,01722222222,monthly standard',
  'S-3,Tanvir Khan,A,01733333333,Monthly Standard',
  'S-4,Bad Phone,A,12345,Monthly Standard', // bad phone
  'S-5,Bad Plan,A,01755555555,Gold', // unknown plan
].join('\n');

// Cloudinary returns raw files as <signed id>.csv
const newFileId = () => `feepay-imports/${randomUUID()}.csv`;

async function waitFor<T>(
  read: () => Promise<T>,
  done: (v: T) => boolean,
  ms = 30_000,
): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v)) return v;
    if (Date.now() > until)
      throw new Error(`timed out; last value: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

describe('CSV import: API checks, worker, reconciliation (C4)', () => {
  let app: INestApplication;
  let db: Db;
  let admin: string;
  let staff: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    await seedBasics(db);
    admin = await login(app, 'admin@test.local');
    staff = await login(app, 'staff.a@test.local');
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    await seedBasics(db);
    await resetQueues(app);
  });

  const startImport = (fileId: string) =>
    http().post('/api/imports').set('Cookie', staff).send({ fileId });
  const importRow = (id: string) =>
    db
      .select()
      .from(importJobs)
      .where(eq(importJobs.id, id))
      .then((r) => r[0]);

  it('rejects a fake CSV (binary content), a wrong header and a file over 5 MB', async () => {
    const png = newFileId();
    memoryFiles.place(
      png,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
    );
    expect((await startImport(png).expect(400)).body.message).toMatch(/binary/);

    const wrong = newFileId();
    memoryFiles.place(wrong, 'name,phone\nRafi,017');
    expect((await startImport(wrong).expect(400)).body.message).toMatch(
      /first line/,
    );

    const big = newFileId();
    memoryFiles.place(big, Buffer.alloc(5 * 1024 * 1024 + 1, 'a'));
    expect((await startImport(big).expect(400)).body.message).toMatch(/5 MB/);

    await startImport('../../etc/passwd').expect(400); // fileId must come from /imports/sign
    expect(await db.select().from(importJobs)).toHaveLength(0);
  });

  it("the admin cannot import (student lists are the staff's)", async () => {
    await http()
      .post('/api/imports')
      .set('Cookie', admin)
      .send({ fileId: newFileId() })
      .expect(403);
  });

  it('202 at once; the worker saves good rows and lists bad rows; running it again changes nothing', async () => {
    const fileId = newFileId();
    memoryFiles.place(fileId, GOOD_CSV);
    const res = await startImport(fileId).expect(202);
    expect(res.body.status).toBe('queued');

    const worker = await createTestWorker();
    try {
      const done = await waitFor(
        () => importRow(res.body.id),
        (r) => r.status === 'done',
      );
      // Staff of batch A: the batch B row (line 3) is rejected too.
      expect(done).toMatchObject({
        totalRows: 5,
        processedRows: 5,
        failedRows: 3,
      });
      expect((done.errors as { line: number }[]).map((e) => e.line)).toEqual([
        3, 5, 6,
      ]);
    } finally {
      await worker.close();
    }
    const codes = (await db.select({ c: students.studentCode }).from(students))
      .map((r) => r.c)
      .sort();
    expect(codes).toEqual(['A-1', 'B-1', 'S-1', 'S-3']);

    // At-least-once: the same import delivered again (retry, crash) is a no-op...
    const runner = new ImportRunner(db, memoryFiles, new AuditService(db));
    await runner.run(res.body.id);
    // ...and even a forced re-run of every row upserts by student_code: still one row each.
    await db
      .update(importJobs)
      .set({ status: 'processing' })
      .where(eq(importJobs.id, res.body.id));
    await runner.run(res.body.id);
    expect(await db.select().from(students)).toHaveLength(4);
  });

  it('queue wiped before the worker ran → worker start re-adds it and the import completes', async () => {
    const fileId = newFileId();
    memoryFiles.place(fileId, GOOD_CSV);
    const res = await startImport(fileId).expect(202);
    await resetQueues(app); // Redis lost the job; PostgreSQL still says "queued"
    const queue = app.get<Queue>(getQueueToken(IMPORTS_QUEUE));
    expect(await queue.getJob(`import-${res.body.id}`)).toBeUndefined();

    const worker = await createTestWorker(); // reconcile runs on start
    try {
      const done = await waitFor(
        () => importRow(res.body.id),
        (r) => r.status === 'done',
      );
      expect(done.processedRows).toBe(5);
    } finally {
      await worker.close();
    }
  });
});

describe('CSV import when Redis is down (C4)', () => {
  let app: INestApplication;
  let db: Db;
  let worker: INestApplicationContext | undefined;

  beforeAll(async () => {
    ({ app, db } = await createTestApp((b) =>
      b.overrideProvider(getQueueToken(IMPORTS_QUEUE)).useValue({
        add: () => Promise.reject(new Error('Connection is closed.')),
      }),
    ));
  });
  afterAll(async () => {
    await worker?.close();
    await app.close();
  });

  it('returns 503 and marks the import failed (never silently queued)', async () => {
    await resetDb(db);
    await seedBasics(db);
    const staff = await login(app, 'staff.a@test.local');
    const fileId = newFileId();
    memoryFiles.place(fileId, GOOD_CSV);
    await request(app.getHttpServer())
      .post('/api/imports')
      .set('Cookie', staff)
      .send({ fileId })
      .expect(503);
    const [row] = await db.select().from(importJobs);
    expect(row).toMatchObject({
      status: 'failed',
      error: 'queue unavailable, please upload again',
    });
  });
});
