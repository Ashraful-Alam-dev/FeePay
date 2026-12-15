import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Readable } from 'node:stream';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import type { Db } from '../src/db/client';
import { DB } from '../src/db/database.module';
import { feePlans, students, users } from '../src/db/schema';
import { FileStore, UploadTicket } from '../src/imports/file-store';
import { ALL_QUEUES } from '../src/queue/queue.config';
import { RedisService } from '../src/redis/redis.service';
import { WorkerModule } from '../src/worker.module';

type Customize = (b: TestingModuleBuilder) => TestingModuleBuilder;

/** Boots the real api (real config, DB pool, Redis queues) against the test database. */
export async function createTestApp(
  customize: Customize = (b) => b,
): Promise<{ app: INestApplication; db: Db }> {
  const moduleRef = await customize(
    Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FileStore)
      .useValue(memoryFiles),
  ).compile();
  const app = moduleRef.createNestApplication({ logger: ['error', 'warn'] });
  configureApp(app);
  await app.init();
  // Rate limit, cache and idempotency keys now live in Redis (D-033) and outlive an
  // app instance; every suite starts with none, as it did with the in-memory ones.
  const redis = app.get(RedisService);
  if (!redis.prefix.includes('test'))
    throw new Error('createTestApp refused: not the test prefix');
  await redis.delPattern('*');
  return { app, db: app.get<Db>(DB) };
}

/** Boots the real worker (BullMQ workers + cron + start-up reconcile). */
export async function createTestWorker(
  customize: Customize = (b) => b,
): Promise<INestApplicationContext> {
  const moduleRef = await customize(
    Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(FileStore)
      .useValue(memoryFiles),
  ).compile();
  moduleRef.useLogger(['error', 'warn']);
  await moduleRef.init(); // a TestingModule is itself an application context
  return moduleRef;
}

/**
 * Empties every table. Refuses to run unless connected to a *_test database,
 * so a wrong .env can never wipe real data.
 */
export async function resetDb(db: Db): Promise<void> {
  const { rows } = await db.execute<{ name: string }>(
    sql`select current_database() as name`,
  );
  if (!rows[0]?.name.endsWith('_test')) {
    throw new Error(
      `resetDb refused: connected to "${rows[0]?.name}", not a *_test database`,
    );
  }
  await db.execute(sql`
    TRUNCATE users, refresh_tokens, fee_plans, students, invoices, payments, jobs, job_items, notifications, expenses, expense_files, recurring_bills, fee_reminders,
             employees, payroll_runs, payroll_entries, payslips, refunds,
             ledger_entries, import_jobs, reminders_log, job_runs, audit_log
    RESTART IDENTITY CASCADE
  `);
}

/** Empties both test queues (they live under TEST_BULLMQ_PREFIX, never the real prefix). */
export async function resetQueues(app: INestApplicationContext): Promise<void> {
  for (const name of ALL_QUEUES) {
    const queue = app.get<Queue>(getQueueToken(name));
    if (!queue.opts.prefix?.includes('test'))
      throw new Error('resetQueues refused: not the test prefix');
    await queue.obliterate({ force: true });
  }
  // Cache, rate limit and idempotency keys of the test prefix.
  const redis = app.get(RedisService);
  if (!redis.prefix.includes('test'))
    throw new Error('resetQueues refused: not the test prefix');
  await redis.delPattern('*');
}

export const PASSWORD = 'test-password-1';

/**
 * 1 plan, admin, staff of batch A, student A-1 (batch A) and B-1 (batch B).
 * Users get fixed ids, so cookies from one login stay valid after resetDb + seedBasics
 * (the access JWT carries the user id) and tests stay under the login rate limit.
 */
export const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
export const STAFF_A_ID = '00000000-0000-4000-8000-000000000002';

export async function seedBasics(db: Db) {
  const hash = await hashPassword(PASSWORD);
  const [plan] = await db
    .insert(feePlans)
    .values({
      name: 'Monthly Standard',
      amount: '1000.00',
      dueDay: 10,
      lateFee: '100.00',
    })
    .returning();
  const [admin] = await db
    .insert(users)
    .values({
      id: ADMIN_ID,
      email: 'admin@test.local',
      passwordHash: hash,
      role: 'admin',
    })
    .returning();
  const [staffA] = await db
    .insert(users)
    .values({
      id: STAFF_A_ID,
      email: 'staff.a@test.local',
      passwordHash: hash,
      role: 'staff',
      batch: 'A',
    })
    .returning();
  const [studentA, studentB] = await db
    .insert(students)
    .values([
      {
        studentCode: 'A-1',
        name: 'Rafi Ahmed',
        batch: 'A',
        guardianPhone: '01700000001',
        feePlanId: plan.id,
      },
      {
        studentCode: 'B-1',
        name: 'Nusrat Islam',
        batch: 'B',
        guardianPhone: '01700000002',
        feePlanId: plan.id,
      },
    ])
    .returning();
  return { plan, admin, staffA, studentA, studentB };
}

/** Cookies from Set-Cookie, as one Cookie header ("a=1; b=2"). */
export function cookiesFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return (raw ?? []).map((c) => c.split(';')[0]).join('; ');
}

export function cookieValue(
  res: request.Response,
  name: string,
): string | undefined {
  const raw =
    (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  const hit = raw.find((c) => c.startsWith(`${name}=`));
  return hit?.split(';')[0].slice(name.length + 1);
}

export async function login(
  app: INestApplication,
  email: string,
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);
  return cookiesFrom(res);
}

/** In-memory stand-in for Cloudinary: tests must not depend on a file host. */
class MemoryFiles extends FileStore {
  files = new Map<string, Buffer>();
  /** Test setup: place a file under a known id (the browser's upload in real life). */
  place(fileId: string, content: string | Buffer) {
    this.files.set(
      fileId,
      Buffer.isBuffer(content) ? content : Buffer.from(content),
    );
  }
  signUpload(): UploadTicket {
    return {
      uploadUrl: 'memory://upload',
      fields: { public_id: 'feepay-imports/x' },
    };
  }
  async size(fileId: string) {
    return this.files.get(fileId)?.length ?? null;
  }
  async open(fileId: string) {
    const buf = this.files.get(fileId);
    if (!buf) throw new Error('not found');
    return Readable.from([buf]);
  }
  async remove(fileId: string) {
    this.files.delete(fileId);
  }
  async put(folder: string, content: Buffer, ext: string) {
    const id = `${folder}/${randomUUID()}${ext ? `.${ext}` : ''}`;
    this.files.set(id, content);
    return id;
  }
}
export const memoryFiles = new MemoryFiles();
