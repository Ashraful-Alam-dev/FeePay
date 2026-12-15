import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { dhakaToday } from '../src/common/dates';
import { AuditService } from '../src/audit/audit.service';
import { rate, StatementService } from '../src/reports/statement.service';
import type { Db } from '../src/db/client';
import { auditLog, invoices } from '../src/db/schema';
import { InvoicesService } from '../src/invoices/invoices.service';
import { createTestApp, login, resetDb, seedBasics } from './helpers';

describe('Summary report PDF (admin)', () => {
  let app: INestApplication;
  let db: Db;
  let admin: string;
  let staff: string;
  let seed: Awaited<ReturnType<typeof seedBasics>>;
  const http = () => request(app.getHttpServer());
  const binary = (
    res: request.Response,
    cb: (err: Error | null, body: Buffer) => void,
  ) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  };

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    seed = await seedBasics(db);
    admin = await login(app, 'admin@test.local');
    staff = await login(app, 'staff.a@test.local');
    await new InvoicesService(db).generateForPeriod('2026-11-01'); // 2 × 1,000 BDT, due 2026-11-10
    const [inv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.studentId, seed.studentA.id));
    await http()
      .post('/api/payments')
      .set('Cookie', staff)
      .set('Idempotency-Key', randomUUID())
      .send({ invoiceId: inv.id, amount: '600', method: 'bkash' })
      .expect(201);
  });
  afterAll(() => app.close());

  it('rate is exact and rounds to 0.1 %', () => {
    expect(rate('600.00', '2000.00')).toBe('30.0');
    expect(rate('1.00', '3.00')).toBe('33.3');
    expect(rate('2.00', '3.00')).toBe('66.7');
    expect(rate('0.00', '0.00')).toBeNull();
  });

  it('billed figures use due dates; cash received uses payment dates', async () => {
    const reports = new StatementService(db, new AuditService(db));
    const nov = await reports.build('2026-11-01', '2026-11-30');
    expect(nov.summary).toMatchObject({
      invoices: 2,
      billed: '2000.00',
      paidOnBilled: '600.00',
      rate: '30.0',
      outstanding: '1400.00',
      payments: 0, // the payment was recorded today, not in November
      cashReceived: '0.00',
    });
    expect(
      nov.batches.map((b) => [b.batch, b.billed, b.paidOnBilled, b.rate]),
    ).toEqual([
      ['A', '1000.00', '600.00', '60.0'],
      ['B', '1000.00', '0.00', '0.0'],
    ]);
    expect(nov.feeTypes).toEqual([
      {
        feeType: 'tuition',
        invoices: 2,
        billed: '2000.00',
        paid: '600.00',
        outstanding: '1400.00',
      },
    ]);

    const toToday = await reports.build('2026-11-01', dhakaToday());
    expect(toToday.summary).toMatchObject({
      payments: 1,
      cashReceived: '600.00',
    });
    expect(toToday.methods).toEqual([
      { method: 'bkash', payments: 1, amount: '600.00' },
    ]);
  });

  it('admin downloads a PDF and the download is audited', async () => {
    const res = await http()
      .get('/api/reports/statement?from=2026-11-01&to=2026-11-30')
      .set('Cookie', admin)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain(
      'feepay-report-2026-11-01-to-2026-11-30.pdf',
    );
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const rows = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'report.download'));
    expect(rows).toHaveLength(1);
  });

  it('staff are refused; bad ranges get a plain 400', async () => {
    await http()
      .get('/api/reports/statement?from=2026-11-01&to=2026-11-30')
      .set('Cookie', staff)
      .expect(403);
    const bad = async (qs: string) =>
      (
        await http()
          .get(`/api/reports/statement?${qs}`)
          .set('Cookie', admin)
          .expect(400)
      ).body.message;
    expect(await bad('from=2026-11-30&to=2026-11-01')).toBe(
      'The start date must be on or before the end date',
    );
    expect(await bad('from=2026-02-30&to=2026-03-01')).toBe(
      'Please pick real calendar dates',
    );
    expect(await bad('from=2020-01-01&to=2026-01-01')).toBe(
      'A report can cover at most 3 years',
    );
    await http()
      .get('/api/reports/statement?from=nov&to=2026-11-30')
      .set('Cookie', admin)
      .expect(400);
  });
});
