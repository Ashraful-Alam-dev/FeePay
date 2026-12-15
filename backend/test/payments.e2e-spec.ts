import { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { invoices, ledgerEntries, payments, students } from '../src/db/schema';
import { RedisService } from '../src/redis/redis.service';
import { dhakaMonthStart } from '../src/common/dates';
import { InvoicesService } from '../src/invoices/invoices.service';
import { LedgerWriter } from '../src/payments/ledger.writer';
import { createTestApp, login, resetDb, seedBasics } from './helpers';

const PERIOD = '2026-12-01';

describe('Invoices, payments, idempotency, dashboard cache (C3)', () => {
  let app: INestApplication;
  let db: Db;
  let admin: string;
  let staff: string;
  let seed: Awaited<ReturnType<typeof seedBasics>>;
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
    seed = await seedBasics(db);
  });

  const invoiceOf = async (studentId: string) =>
    (
      await db.select().from(invoices).where(eq(invoices.studentId, studentId))
    )[0];

  const pay = (
    cookie: string,
    invoiceId: string,
    amount: string,
    key = randomUUID(),
  ) =>
    http()
      .post('/api/payments')
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({ invoiceId, amount, method: 'cash' });

  describe('invoice generation', () => {
    it('generating twice gives the same counts and one ledger row per invoice', async () => {
      const first = await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      const second = await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      expect(first.body.created).toBe(1); // staff of batch A: only their own student
      expect(second.body.created).toBe(0);

      const { rows } = await db.execute<{
        invoices: number;
        ledger: number;
      }>(sql`
        SELECT (SELECT count(*)::int FROM invoices) AS invoices,
               (SELECT count(*)::int FROM ledger_entries WHERE type = 'invoice') AS ledger`);
      expect(rows[0]).toEqual({ invoices: 1, ledger: 1 });
    });

    it('two generations at the same moment still create each invoice once', async () => {
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          http()
            .post(`/api/invoices/generate?period=${PERIOD}`)
            .set('Cookie', staff),
        ),
      );
      expect(
        results.map((r) => r.body.created).reduce((a, b) => a + b, 0),
      ).toBe(1);
      const ledger = await db.select().from(ledgerEntries);
      expect(ledger).toHaveLength(1);
    });

    it("the admin cannot generate (fees are the staff's); a bad period is rejected", async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', admin)
        .expect(403);
      await http()
        .post('/api/invoices/generate?period=2026-12-05')
        .set('Cookie', staff)
        .expect(400);
    });
  });

  describe('payments', () => {
    let invoiceId: string;
    beforeEach(async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      invoiceId = (await invoiceOf(seed.studentA.id)).id; // 1,000 BDT
    });

    it('a partial then a final payment: exact balances and ledger', async () => {
      const r1 = await pay(staff, invoiceId, '333.33').expect(201);
      expect(r1.body.invoice).toMatchObject({
        amountPaid: '333.33',
        remaining: '666.67',
        status: 'partial',
      });
      const r2 = await pay(staff, invoiceId, '666.67').expect(201);
      expect(r2.body.invoice).toMatchObject({
        amountPaid: '1000.00',
        remaining: '0.00',
        status: 'paid',
      });
      await pay(staff, invoiceId, '1').expect(400); // already paid

      const ledger = await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.invoiceId, invoiceId));
      expect(ledger.map((l) => [l.type, l.amount, l.balanceAfter])).toEqual(
        expect.arrayContaining([
          ['invoice', '1000.00', '1000.00'],
          ['payment', '-333.33', '666.67'],
          ['payment', '-666.67', '0.00'],
        ]),
      );
    });

    it('10 parallel 500 BDT payments on a 1,000 BDT invoice → exactly 2 succeed', async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => pay(staff, invoiceId, '500')),
      );
      const codes = results.map((r) => r.status).sort();
      expect(codes.filter((c) => c === 201)).toHaveLength(2);
      expect(codes.filter((c) => c === 400)).toHaveLength(8);

      const inv = await invoiceOf(seed.studentA.id);
      expect(inv).toMatchObject({ amountPaid: '1000.00', status: 'paid' });
      const { rows } = await db.execute<{ total: string }>(
        sql`SELECT sum(amount)::text AS total FROM payments WHERE invoice_id = ${invoiceId}`,
      );
      expect(rows[0].total).toBe('1000.00');
    });

    it('staff of batch A cannot pay a batch B invoice (404)', async () => {
      await new InvoicesService(db).generateForPeriod(PERIOD); // the cron bills batch B too
      const invB = await invoiceOf(seed.studentB.id);
      await pay(staff, invB.id, '100').expect(404);
    });

    it('overpaying is refused with the remaining balance', async () => {
      const res = await pay(staff, invoiceId, '1000.01').expect(400);
      expect(res.body.message).toContain('1000.00');
    });
  });

  describe('Idempotency-Key', () => {
    let invoiceId: string;
    beforeEach(async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      invoiceId = (await invoiceOf(seed.studentA.id)).id;
    });

    it('same key twice → one payment and the identical response', async () => {
      const key = randomUUID();
      const a = await pay(staff, invoiceId, '200', key).expect(201);
      const b = await pay(staff, invoiceId, '200', key).expect(201);
      expect(b.body).toEqual(a.body);
      expect(await db.select().from(payments)).toHaveLength(1);
    });

    it('same key with a different body → 422', async () => {
      const key = randomUUID();
      await pay(staff, invoiceId, '200', key).expect(201);
      await pay(staff, invoiceId, '300', key).expect(422);
      expect(await db.select().from(payments)).toHaveLength(1);
    });

    it('two simultaneous requests with one key → one payment', async () => {
      const key = randomUUID();
      const results = await Promise.all([
        pay(staff, invoiceId, '200', key),
        pay(staff, invoiceId, '200', key),
      ]);
      const codes = results.map((r) => r.status);
      expect(codes).toContain(201);
      expect(codes.every((c) => c === 201 || c === 409)).toBe(true);
      expect(await db.select().from(payments)).toHaveLength(1);
    });

    it('an admin cannot record a payment or read a screenshot', async () => {
      await pay(admin, invoiceId, '100').expect(403);
      await http()
        .post('/api/payments/read-proof')
        .set('Cookie', admin)
        .expect(403);
      expect(await db.select().from(payments)).toHaveLength(0);
    });

    it('a missing key is refused', async () => {
      await http()
        .post('/api/payments')
        .set('Cookie', staff)
        .send({ invoiceId, amount: '1', method: 'cash' })
        .expect(400);
    });
  });

  describe('dashboard cache', () => {
    it('second read is cached; a payment makes it fresh at once', async () => {
      await http()
        .post(`/api/invoices/generate?period=2026-12-01`)
        .set('Cookie', staff)
        .expect(201);
      await new InvoicesService(db).generateForPeriod('2026-12-01'); // the cron bills batch B too
      const invoiceId = (await invoiceOf(seed.studentA.id)).id;

      const d1 = await http()
        .get('/api/dashboard')
        .set('Cookie', admin)
        .expect(200);
      const d2 = await http()
        .get('/api/dashboard')
        .set('Cookie', admin)
        .expect(200);
      expect(d2.body.computedAt).toBe(d1.body.computedAt); // served from the cache

      await pay(staff, invoiceId, '250').expect(201);
      const d3 = await http()
        .get('/api/dashboard')
        .set('Cookie', admin)
        .expect(200);
      expect(d3.body.computedAt).not.toBe(d1.body.computedAt);
      expect(d3.body.outstanding).toBe('1750.00'); // both batches: 2 x 1,000 - 250
    });

    it('staff cannot see the dashboard', async () => {
      await http().get('/api/dashboard').set('Cookie', staff).expect(403);
      await http()
        .get('/api/dashboard/charts')
        .set('Cookie', staff)
        .expect(403);
    });
  });

  describe('staff performance', () => {
    it('shows what each staff member collected and their batch collection rate', async () => {
      const month = dhakaMonthStart();
      await http()
        .post(`/api/invoices/generate?period=${month}`)
        .set('Cookie', staff)
        .expect(201);
      const invoiceId = (await invoiceOf(seed.studentA.id)).id;
      await pay(staff, invoiceId, '400').expect(201);

      await http()
        .get('/api/staff/performance')
        .set('Cookie', staff)
        .expect(403);
      const res = await http()
        .get('/api/staff/performance')
        .set('Cookie', admin)
        .expect(200);
      expect(res.body.month).toBe(month);
      expect(res.body.staff).toEqual([
        expect.objectContaining({
          email: 'staff.a@test.local',
          batch: 'A',
          activeStudents: 1,
          paymentsThisMonth: 1,
          collectedThisMonth: '400.00',
          collectedAllTime: '400.00',
          billedThisMonth: '1000.00',
          paidThisMonth: '400.00',
          collectionRate: 40,
          outstanding: '600.00',
        }),
      ]);
    });
  });

  describe('staff home', () => {
    it('shows my collections and who owes; reminds a guardian once a day', async () => {
      await http()
        .post(`/api/invoices/generate?period=${dhakaMonthStart()}`)
        .set('Cookie', staff)
        .expect(201);
      const inv = await invoiceOf(seed.studentA.id);
      await pay(staff, inv.id, '300').expect(201);

      await http().get('/api/staff/me').set('Cookie', admin).expect(403);
      const me = await http()
        .get('/api/staff/me')
        .set('Cookie', staff)
        .expect(200);
      expect(me.body).toMatchObject({
        name: 'Staff A',
        batch: 'A',
        collectedToday: { count: 1, amount: '300.00' },
        collectedThisMonth: { count: 1, amount: '300.00' },
        batchRate: 30,
        rank: 1,
      });
      expect(me.body.due).toEqual([
        expect.objectContaining({
          studentCode: 'A-1',
          owed: '700.00',
          overdueInvoices: 0,
        }),
      ]); // only batch A

      // Nothing overdue yet: no reminder.
      await http()
        .post(`/api/staff/reminders/${seed.studentA.id}`)
        .set('Cookie', staff)
        .expect(409);
      await db
        .update(invoices)
        .set({ status: 'overdue' })
        .where(eq(invoices.id, inv.id));
      const sent = await http()
        .post(`/api/staff/reminders/${seed.studentA.id}`)
        .set('Cookie', staff)
        .expect(201);
      expect(sent.body).toMatchObject({
        sentTo: '01700000001',
        balance: '700.00',
        status: 'queued',
      }); // goes through the outbox
      await http()
        .post(`/api/staff/reminders/${seed.studentA.id}`)
        .set('Cookie', staff)
        .expect(409); // once a day
      await http()
        .post(`/api/staff/reminders/${seed.studentB.id}`)
        .set('Cookie', staff)
        .expect(404); // other batch
      const again = await http()
        .get('/api/staff/me')
        .set('Cookie', staff)
        .expect(200);
      expect(again.body.due[0].remindedToday).toBe(true);
    });

    it('only staff add one-off invoices', async () => {
      const body = {
        studentId: seed.studentA.id,
        feeType: 'exam',
        amount: '500',
        dueDate: '2026-12-20',
      };
      await http()
        .post('/api/invoices')
        .set('Cookie', admin)
        .send(body)
        .expect(403);
      await http()
        .post('/api/invoices')
        .set('Cookie', staff)
        .send(body)
        .expect(201);
    });
  });

  describe('payment with a transaction ID', () => {
    it('a TrxID pays only once; cash ignores it', async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      const invoiceId = (await invoiceOf(seed.studentA.id)).id;
      const send = (method: string, trxId: string) =>
        http()
          .post('/api/payments')
          .set('Cookie', staff)
          .set('Idempotency-Key', randomUUID())
          .send({ invoiceId, amount: '100', method, trxId });
      await send('bkash', 'ABC12345XY').expect(201);
      await send('nagad', 'ABC12345XY').expect(409);
      await send('cash', 'ABC12345XY').expect(201); // cash: TrxID dropped, no clash
      const rows = await db.select().from(payments);
      expect(rows.map((r) => r.trxId).sort()).toEqual(['ABC12345XY', null]);
    });

    it('one screenshot pays one due: a bigger transfer pays it in full and the extra is marked for refund (D-031)', async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      const invoiceId = (await invoiceOf(seed.studentA.id)).id; // 1000.00 due
      const res = await http()
        .post('/api/payments')
        .set('Cookie', staff)
        .set('Idempotency-Key', randomUUID())
        .send({
          invoiceId,
          amount: '1050',
          method: 'bkash',
          trxId: 'CLQ2HMI3MU',
        })
        .expect(201);
      expect(res.body.invoice).toMatchObject({
        status: 'paid',
        remaining: '0.00',
      });
      expect(res.body.payment).toMatchObject({
        amount: '1000.00',
        extraAmount: '50.00',
      });
      expect(res.body.refundNote).toBe(
        'Refund extra 50.00 BDT to the guardian (Staff A).',
      );
      const ledger = await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.type, 'payment'));
      expect(ledger.map((l) => l.amount)).toEqual(['-1000.00']); // only the due reaches the ledger
    });

    it('the same TrxID on another student is refused and names where it was used', async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      const a = (await invoiceOf(seed.studentA.id)).id;
      await http()
        .post('/api/payments')
        .set('Cookie', staff)
        .set('Idempotency-Key', randomUUID())
        .send({
          invoiceId: a,
          amount: '300',
          method: 'bkash',
          trxId: 'TRX0000AAA',
        })
        .expect(201);
      // Another student (batch A) paying with the same screenshot.
      const [other] = await db
        .insert(students)
        .values({
          studentCode: 'A-2',
          name: 'Sibling',
          batch: 'A',
          guardianPhone: '01700000009',
          feePlanId: seed.plan.id,
        })
        .returning();
      await http()
        .post('/api/invoices')
        .set('Cookie', staff)
        .send({
          studentId: other.id,
          feeType: 'exam',
          amount: '300',
          dueDate: '2026-12-20',
        })
        .expect(201);
      const b = (await invoiceOf(other.id)).id;
      const res = await http()
        .post('/api/payments')
        .set('Cookie', staff)
        .set('Idempotency-Key', randomUUID())
        .send({
          invoiceId: b,
          amount: '300',
          method: 'bkash',
          trxId: 'TRX0000AAA',
        })
        .expect(409);
      expect(res.body.message).toContain(seed.studentA.studentCode);
      expect(res.body.message).toContain('One screenshot pays one due');
    });

    it('cash more than the due is still refused', async () => {
      await http()
        .post(`/api/invoices/generate?period=${PERIOD}`)
        .set('Cookie', staff)
        .expect(201);
      const invoiceId = (await invoiceOf(seed.studentA.id)).id;
      await http()
        .post('/api/payments')
        .set('Cookie', staff)
        .set('Idempotency-Key', randomUUID())
        .send({ invoiceId, amount: '1050', method: 'cash' })
        .expect(400);
    });

    it('a screenshot without an image is refused and records nothing', async () => {
      await http()
        .post('/api/payments/read-proof')
        .set('Cookie', staff)
        .expect(400);
      expect(await db.select().from(payments)).toHaveLength(0);
    });
  });
});

describe('Atomic payment: a failed ledger insert leaves nothing behind (C3)', () => {
  let app: INestApplication;
  let db: Db;

  beforeAll(async () => {
    ({ app, db } = await createTestApp((b) =>
      b.overrideProvider(LedgerWriter).useValue({
        write: async () => {
          throw new Error('ledger insert failed');
        },
      }),
    ));
  });
  afterAll(() => app.close());

  it('payment, invoice update and idempotency key are all rolled back', async () => {
    await resetDb(db);
    const seed = await seedBasics(db);
    const admin = await login(app, 'admin@test.local');
    const staff = await login(app, 'staff.a@test.local');
    await request(app.getHttpServer())
      .post(`/api/invoices/generate?period=${PERIOD}`)
      .set('Cookie', staff)
      .expect(201);
    const [inv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.studentId, seed.studentA.id));

    const key = randomUUID();
    await request(app.getHttpServer())
      .post('/api/payments')
      .set('Cookie', staff)
      .set('Idempotency-Key', key)
      .send({ invoiceId: inv.id, amount: '500', method: 'bkash' })
      .expect(500);

    const [after] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, inv.id));
    expect(after).toMatchObject({ amountPaid: '0.00', status: 'unpaid' });
    expect(await db.select().from(payments)).toHaveLength(0);
    expect(
      await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.type, 'payment')),
    ).toHaveLength(0);
    const redis = app.get(RedisService);
    expect(
      await redis.client.exists(
        redis.key(`idem:payment:${seed.staffA.id}:${key}`),
      ),
    ).toBe(0); // key freed for a retry
  });
});
