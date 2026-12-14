import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import {
  auditLog,
  invoices,
  jobs,
  ledgerEntries,
  payments,
} from '../src/db/schema';
import { InvoicesService } from '../src/invoices/invoices.service';
import { ReportsService } from '../src/reports/reports.service';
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
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    await resetQueues(app);
    const seed = await seedBasics(db);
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
        .set('Cookie', admin)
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
    // More than is left: refused. Staff: forbidden.
    await http()
      .post(`/api/payments/${p.body.payment.id}/refund`)
      .set('Cookie', admin)
      .set('idempotency-key', 'refund-key-2')
      .send({ amount: '701', method: 'cash', reason: 'too much' })
      .expect(400);
    await http()
      .post(`/api/payments/${p.body.payment.id}/refund`)
      .set('Cookie', staff)
      .set('idempotency-key', 'refund-key-3')
      .send({ amount: '1', method: 'cash', reason: 'nope' })
      .expect(403);
  });

  it('void: the payment stays, marked voided; the invoice goes back and its TrxID can be used again', async () => {
    const p = await pay('1000', 'bkash', 'TRX12345678');
    await http()
      .post(`/api/payments/${p.body.payment.id}/void`)
      .set('Cookie', admin)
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
      .set('Cookie', admin)
      .send({ reason: 'again' })
      .expect(409);
    const list = await http()
      .get(`/api/students/${(await invoice()).studentId}/payments`)
      .set('Cookie', admin)
      .expect(200);
    expect(list.body).toHaveLength(2);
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
