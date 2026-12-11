import { INestApplication } from '@nestjs/common';
import { desc } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { auditLog, invoices } from '../src/db/schema';
import { createTestApp, login, PASSWORD, resetDb, seedBasics } from './helpers';

describe('Audit log', () => {
  let app: INestApplication;
  let db: Db;
  let seed: Awaited<ReturnType<typeof seedBasics>>;
  let staff: string;
  let admin: string;
  const http = () => request(app.getHttpServer());

  // Failed requests are written after the response goes out, so wait a moment for them.
  async function lastMessage(): Promise<string> {
    for (let i = 0; i < 20; i++) {
      const [row] = await db
        .select()
        .from(auditLog)
        .orderBy(desc(auditLog.createdAt))
        .limit(1);
      if (row) return row.message;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('no audit row');
  }

  async function waitForCount(n: number) {
    for (let i = 0; i < 20; i++) {
      if ((await db.select().from(auditLog)).length >= n) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    seed = await seedBasics(db);
    staff = await login(app, 'staff.a@test.local');
    admin = await login(app, 'admin@test.local');
  });
  afterAll(() => app.close());

  beforeEach(() => db.delete(auditLog));

  it('records a new invoice as a sentence with the student and who did it', async () => {
    await http()
      .post('/api/invoices')
      .set('Cookie', staff)
      .send({
        studentId: seed.studentA.id,
        feeType: 'exam',
        title: 'Mid-term exam',
        amount: '500',
        dueDate: '2026-12-20',
      })
      .expect(201);
    expect(await lastMessage()).toBe(
      'New invoice "Mid-term exam" of 500.00 BDT created for A-1 (Rafi Ahmed) by Staff A',
    );
  });

  it('records a payment in the same transaction as the payment', async () => {
    const [inv] = await db
      .insert(invoices)
      .values({
        studentId: seed.studentA.id,
        period: '2026-11-01',
        amountDue: '1000.00',
        dueDate: '2026-11-10',
      })
      .returning();
    await http()
      .post('/api/payments')
      .set('Cookie', staff)
      .set('Idempotency-Key', 'audit-pay-0001')
      .send({ invoiceId: inv.id, amount: '400', method: 'bkash' })
      .expect(201);
    expect(await lastMessage()).toBe(
      'Payment of 400.00 BDT (bKash) recorded for A-1 (Rafi Ahmed) by Staff A. 600.00 BDT still due.',
    );
  });

  it('records failed requests in plain words', async () => {
    await http()
      .post('/api/invoices/generate?period=2026-12-01')
      .set('Cookie', staff)
      .expect(403);
    expect(await lastMessage()).toBe(
      'Staff A tried to create the monthly tuition invoices, but it failed: Only an admin can do this',
    );

    await db.delete(auditLog);
    await http()
      .post('/api/auth/login')
      .send({ email: 'staff.a@test.local', password: `${PASSWORD}-wrong` })
      .expect(401);
    expect(await lastMessage()).toBe(
      'Sign-in failed for staff.a@test.local: Wrong email or password',
    );

    await db.delete(auditLog);
    const res = await http()
      .post('/api/payments')
      .set('Cookie', staff)
      .set('Idempotency-Key', 'audit-pay-0002')
      .send({ invoiceId: seed.studentB.id, amount: 'abc', method: 'cash' })
      .expect(400);
    expect(res.body.message).toMatch(
      /^Some details are missing or not valid: /,
    );
    expect(await lastMessage()).toMatch(
      /^Staff A tried to record a payment, but it failed: Some details are missing/,
    );
  });

  it('an expired session on a normal page is not logged', async () => {
    await http().get('/api/students').expect(401);
    await new Promise((r) => setTimeout(r, 200));
    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it('only the admin can read the log, newest first, with filters', async () => {
    await http()
      .post('/api/students')
      .set('Cookie', admin)
      .send({
        studentCode: 'A-2',
        name: 'Tania Rahman',
        batch: 'A',
        guardianPhone: '01700000003',
        feePlanId: seed.plan.id,
      })
      .expect(201);
    await http().get('/api/audit').set('Cookie', staff).expect(403);
    await waitForCount(2);

    const all = await http().get('/api/audit').set('Cookie', admin).expect(200);
    expect(all.body.items[0].message).toBe(
      'Staff A tried to view the audit log, but it failed: Only an admin can do this',
    );
    expect(all.body.items[1].message).toBe(
      'New student A-2 (Tania Rahman) added to batch A by Admin',
    );

    const ok = await http()
      .get('/api/audit?outcome=success&q=tania')
      .set('Cookie', admin)
      .expect(200);
    expect(ok.body.total).toBe(1);
    expect(ok.body.items[0].actor).toBe('Admin');
  });
});
