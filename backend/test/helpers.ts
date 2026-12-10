import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { Db } from '../src/db/client';
import { DB } from '../src/db/database.module';

/** Boots the real app (real config, real DB pool) against the test database. */
export async function createTestApp(): Promise<{
  app: INestApplication;
  db: Db;
}> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error', 'warn'] });
  configureApp(app);
  await app.init();
  return { app, db: app.get<Db>(DB) };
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
    TRUNCATE users, refresh_tokens, fee_plans, students, invoices, payments,
             ledger_entries, idempotency_keys, import_jobs, reminders_log, job_runs
    RESTART IDENTITY CASCADE
  `);
}
