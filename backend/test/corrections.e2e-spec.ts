import { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import {
  auditLog,
  invoices,
  jobs,
  ledgerEntries,
  payments,
} from '../src/db/schema';
import { dhakaMonthStart, dhakaToday } from '../src/common/dates';
import { DashboardService } from '../src/dashboard/dashboard.service';
import { StatementService } from '../src/reports/statement.service';
import { InvoicesService } from '../src/invoices/invoices.service';
import { ReportsService } from '../src/reports/reports.service';
import { StaffService } from '../src/staff/staff.service';
import {
  createTestApp,
  login,
  memoryFiles,
  resetDb,
  resetQueues,
  seedBasics,
} from './helpers';

describe('Refunds, voids (step 5) and finance reports (step 4)', () => {
  let app: INestApplication;
  let db: Db;
  let admin: string;
  let staff: string;
  let invoiceId: string;
  let seed: Awaited<ReturnType<typeof seedBasics>>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    await resetQueues(app);
    seed = await seedBasics(db);
    await new InvoicesService(db).generateForPeriod('2027-01-01'); // 1,000 BDT due 2027-01-10, not yet overdue
    [{ id: invoiceId }] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.studentId, seed.studentA.id));
    admin = await login(app, 'admin@test.local');
    staff = await login(app, 'staff.a@test.local');
  });

  const pay = (amount: string, method = 'cash', trxId?: string) =>
    http()
      .post('/api/payments')
      .set('Cookie', staff)
      .set('Idempotency-Key', `k-${Math.random().toString(36).slice(2, 12)}`)
      .send({ invoiceId, amount, method, ...(trxId ? { trxId } : {}) })
      .expect(201);
  const invoice = async () =>
    (await db.select().from(invoices).where(eq(invoices.id, invoiceId)))[0];

  it('refund: the invoice owes it again, ledger and audit record it; a repeated key refunds once', async () => {
    const p = await pay('1000');
    const send = () =>
      http()
        .post(`/api/payments/${p.body.payment.id}/refund`)
        .set('Cookie', staff)
        .set('idempotency-key', 'refund-key-1')
        .send({ amount: '300', method: 'cash', reason: 'Left after one week' });
    expect((await send().expect(201)).body.invoice).toMatchObject({
      paid: '700.00',
      remaining: '300.00',
    });
    await send().expect(201); // same key: same answer, no second refund
    expect(await invoice()).toMatchObject({ amountPaid: '700.00' });
    const ledger = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.type, 'refund'));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      amount: '300.00',
      balanceAfter: '300.00',
    });
    const [a] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'payment.refunded'));
    expect(a.before).toMatchObject({ refunded: '0.00' });
    // More than is left (700.00): refused, by one paisa. Exactly what is left: fine.
    const refund = (amount: string, key: string, cookie = staff) =>
      http()
        .post(`/api/payments/${p.body.payment.id}/refund`)
        .set('Cookie', cookie)
        .set('idempotency-key', key)
        .send({ amount, method: 'cash', reason: 'Settling up' });
    await refund('700.01', 'refund-key-2').expect(400);
    // The admin no longer makes corrections: refunds are the batch staff's.
    await refund('1', 'refund-key-3', admin).expect(403);
    await refund('699.99', 'refund-key-4').expect(201);
    await refund('0.01', 'refund-key-5').expect(201);
    expect(await invoice()).toMatchObject({
      amountPaid: '0.00',
      status: 'unpaid',
    });
    await refund('0.01', 'refund-key-6').expect(409); // nothing left
    // Partly refunded payments cannot be voided as well.
    await http()
      .post(`/api/payments/${p.body.payment.id}/void`)
      .set('Cookie', staff)
      .send({ reason: 'Wrong student' })
      .expect(409);
  });

  it('void: the payment stays, marked voided; the invoice goes back and its TrxID can be used again', async () => {
    const p = await pay('1000', 'bkash', 'TRX12345678');
    await http()
      .post(`/api/payments/${p.body.payment.id}/void`)
      .set('Cookie', staff)
      .send({ reason: 'Wrong student' })
      .expect(200);
    expect(await invoice()).toMatchObject({
      amountPaid: '0.00',
      status: 'unpaid',
    });
    const [row] = await db
      .select()
      .from(payments)
      .where(eq(payments.id, p.body.payment.id));
    expect(row).toMatchObject({ voidReason: 'Wrong student', trxId: null });
    expect(row.voidedAt).not.toBeNull();
    await pay('1000', 'bkash', 'TRX12345678'); // re-entered correctly
    await http()
      .post(`/api/payments/${p.body.payment.id}/void`)
      .set('Cookie', staff)
      .send({ reason: 'again' })
      .expect(409);
    const list = await http()
      .get(`/api/students/${(await invoice()).studentId}/payments`)
      .set('Cookie', admin)
      .expect(200);
    expect(list.body).toHaveLength(2);
  });

  it("staff only correct their own batch's payments (404 for another batch)", async () => {
    await new InvoicesService(db).generateForPeriod('2027-01-01');
    const [invB] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.studentId, seed.studentB.id));
    // A batch B payment, written straight to the table (only batch B staff could record it).
    const [pB] = await db
      .insert(payments)
      .values({
        invoiceId: invB.id,
        amount: '500.00',
        method: 'cash',
        idempotencyKey: 'direct-batch-b',
        recordedBy: (
          await db.execute<{ id: string }>(
            sql`SELECT id FROM users WHERE email = 'staff.a@test.local'`,
          )
        ).rows[0].id,
      })
      .returning();
    await http()
      .post(`/api/payments/${pB.id}/refund`)
      .set('Cookie', staff)
      .set('idempotency-key', 'other-batch')
      .send({ amount: '1', method: 'cash', reason: 'Not mine' })
      .expect(404);
    await http()
      .post(`/api/payments/${pB.id}/void`)
      .set('Cookie', staff)
      .send({ reason: 'Not mine' })
      .expect(404);
  });

  it('the database itself refuses refunds beyond the payment and voids after a refund', async () => {
    const p = await pay('1000');
    const staffId = (
      await db.execute<{ id: string }>(
        sql`SELECT id FROM users WHERE email = 'staff.a@test.local'`,
      )
    ).rows[0].id;
    const insert = (amount: string) =>
      db.execute(sql`INSERT INTO refunds (payment_id, amount, method, reason, created_by)
                     VALUES (${p.body.payment.id}, ${amount}, 'cash', 'direct', ${staffId})`);
    const codeOf = (e: unknown) => {
      for (
        let x = e as { code?: string; cause?: unknown } | undefined;
        x;
        x = x.cause as typeof x
      )
        if (x.code) return x.code;
    };
    const failsWith = async (q: Promise<unknown>) => {
      try {
        await q;
        return 'no error';
      } catch (e) {
        return codeOf(e);
      }
    };
    await insert('600.00');
    expect(await failsWith(insert('400.01'))).toBe('23514');
    expect(
      await failsWith(
        db.execute(
          sql`UPDATE payments SET voided_at = now() WHERE id = ${p.body.payment.id}`,
        ),
      ),
    ).toBe('23514');
  });

  it('after a payment, a partial refund and a void, every total agrees (net cash)', async () => {
    const kept = await pay('600');
    const wrong = await pay('400', 'bkash', 'TRXWRONG0001');
    await http()
      .post(`/api/payments/${kept.body.payment.id}/refund`)
      .set('Cookie', staff)
      .set('idempotency-key', 'net-refund-1')
      .send({ amount: '150.50', method: 'nagad', reason: 'Overcharged' })
      .expect(201);
    await http()
      .post(`/api/payments/${wrong.body.payment.id}/void`)
      .set('Cookie', staff)
      .send({ reason: 'Wrong student' })
      .expect(200);
    // 600 in, 150.50 back, the 400 never counted: 449.50 net, and the invoice agrees.
    const NET = '449.50';
    expect(await invoice()).toMatchObject({ amountPaid: NET });

    const month = dhakaMonthStart();
    const ym = month.slice(0, 7);
    const today = dhakaToday();
    const [pl] = await app.get(ReportsService).monthly(ym, ym);
    expect(pl.income).toBe(NET);
    const batchA = (await app.get(ReportsService).batchRevenue(ym, ym)).find(
      (b) => b.batch === 'A',
    )!;
    expect(batchA.collected).toBe(NET);
    const statement = await app.get(StatementService).build(today, today);
    expect(statement.summary).toMatchObject({
      payments: 1,
      refunds: 1,
      refunded: '150.50',
      cashReceived: NET,
    });
    expect(statement.methods.find((m) => m.method === 'nagad')?.amount).toBe(
      '-150.50',
    );
    const trend = (
      await app.get(DashboardService).charts(null, month)
    ).months.at(-1)!;
    expect(trend.collected).toBe(NET);
    const staffA = (await app.get(StaffService).performance(month)).find(
      (x) => x.email === 'staff.a@test.local',
    )!;
    expect(staffA).toMatchObject({
      paymentsThisMonth: 1,
      collectedThisMonth: NET,
      collectedAllTime: NET,
    });
  });

  it('report job: builds a CSV, stores it and finishes with a download name', async () => {
    await pay('1000');
    const res = await http()
      .post('/api/reports/finance/generate')
      .set('Cookie', admin)
      .send({
        kind: 'income-expense',
        format: 'csv',
        from: '2026-11',
        to: '2026-12',
      })
      .expect(202);
    await app.get(ReportsService).generate(res.body.id);
    const [j] = await db.select().from(jobs).where(eq(jobs.id, res.body.id));
    expect(j).toMatchObject({
      status: 'done',
      resultName: 'income-expense-2026-11_to_2026-12.csv',
    });
    const csv = memoryFiles.files.get(j.resultFile!)!.toString('utf8');
    expect(csv).toContain('Month,Income (BDT)');
    expect(csv).toContain('Total');
    const summary = await http()
      .get('/api/reports/finance/summary?month=2026-12')
      .set('Cookie', admin)
      .expect(200);
    expect(summary.body.cached).toBe(false);
    expect(
      (
        await http()
          .get('/api/reports/finance/summary?month=2026-12')
          .set('Cookie', admin)
      ).body.cached,
    ).toBe(true);
  });
});
