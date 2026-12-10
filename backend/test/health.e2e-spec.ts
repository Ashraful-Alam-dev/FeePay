import { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { createTestApp, resetDb } from './helpers';

describe('Health and test harness', () => {
  let app: INestApplication;
  let db: Db;

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('runs against the test database, never the real one', async () => {
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    expect(rows[0].name).toBe('neondb_test');
  });

  it('resetDb empties the tables', async () => {
    await db.execute(sql`
      INSERT INTO fee_plans (name, amount, due_day, late_fee) VALUES ('Temp', '100.00', 5, '0')
    `);
    await resetDb(db);
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from fee_plans`,
    );
    expect(rows[0].n).toBe(0);
  });

  it('GET /api/health reports PostgreSQL and Redis as up', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up', redis: 'up' });
  });
});
