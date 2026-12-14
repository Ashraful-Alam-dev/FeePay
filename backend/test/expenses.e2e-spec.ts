import { INestApplication } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { auditLog, expenses, notifications } from '../src/db/schema';
import { RecurringBillsService } from '../src/expenses/expenses.service';
import {
  createTestApp,
  login,
  memoryFiles,
  resetDb,
  seedBasics,
} from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

describe('Expenses and utility bills (step 1)', () => {
  let app: INestApplication;
  let db: Db;
  let admin: string;
  let staff: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    await seedBasics(db); // fixed user ids: these cookies stay valid after each reset
    admin = await login(app, 'admin@test.local');
    staff = await login(app, 'staff.a@test.local');
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    await seedBasics(db);
  });

  const submit = (
    cookie: string,
    fields: Record<string, string> = {},
    files: [Buffer, string][] = [],
  ) => {
    let req = http()
      .post('/api/expenses')
      .set('Cookie', cookie)
      .field('category', fields.category ?? 'electricity')
      .field('vendor', fields.vendor ?? 'DESCO')
      .field('amount', fields.amount ?? '4200.50')
      .field('dueDate', fields.dueDate ?? '2026-12-20');
    for (const [buf, name] of files) req = req.attach('files', buf, name);
    return req;
  };

  it('staff submit with files: stored outside the DB, status pending, amount exact', async () => {
    const res = await submit(staff, {}, [
      [PDF, 'bill.pdf'],
      [PNG, 'meter.png'],
    ]).expect(201);
    expect(res.body).toMatchObject({
      status: 'pending',
      amount: '4200.50',
      vendor: 'DESCO',
      submittedByName: 'Staff A',
    });
    expect(
      res.body.files.map((f: { name: string; mime: string }) => [
        f.name,
        f.mime,
      ]),
    ).toEqual([
      ['bill.pdf', 'application/pdf'],
      ['meter.png', 'image/png'],
    ]);
    const [row] = await db.select().from(expenses);
    expect(row.status).toBe('pending');
    // The file itself is in the store; only its id is in PostgreSQL.
    const file = await http()
      .get(`/api/expenses/${row.id}/files/${res.body.files[0].id}`)
      .set('Cookie', staff)
      .expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('refuses a fake type, a 6th file and a file over 5 MB', async () => {
    const stored = () =>
      [...memoryFiles.files.keys()].filter((k) =>
        k.startsWith('feepay-expenses/'),
      ).length;
    const before = stored();
    await submit(staff, {}, [
      [Buffer.from('MZ not really a pdf'), 'bill.pdf'],
    ]).expect(400);
    const six = Array.from(
      { length: 6 },
      (_, i) => [PDF, `f${i}.pdf`] as [Buffer, string],
    );
    await submit(staff, {}, six).expect(400);
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    await submit(staff, {}, [[big, 'big.pdf']]).expect(413);
    expect(await db.select().from(expenses)).toHaveLength(0);
    expect(stored()).toBe(before); // nothing uploaded for a refused request
  });

  it('only admin approves, rejects and pays; each step is audited with before/after', async () => {
    const { body: e } = await submit(staff).expect(201);
    await http()
      .post(`/api/expenses/${e.id}/approve`)
      .set('Cookie', staff)
      .expect(403);
    await http()
      .post(`/api/expenses/${e.id}/pay`)
      .set('Cookie', admin)
      .send({ method: 'bank' })
      .expect(400); // not approved yet
    const approved = await http()
      .post(`/api/expenses/${e.id}/approve`)
      .set('Cookie', admin)
      .expect(200);
    expect(approved.body).toMatchObject({
      status: 'approved',
      approvedByName: 'Admin',
    });
    await http()
      .post(`/api/expenses/${e.id}/reject`)
      .set('Cookie', admin)
      .send({ reason: 'too late' })
      .expect(400);
    const paid = await http()
      .post(`/api/expenses/${e.id}/pay`)
      .set('Cookie', admin)
      .send({ method: 'bank' })
      .expect(200);
    expect(paid.body.status).toBe('paid');
    await http()
      .delete(`/api/expenses/${e.id}`)
      .set('Cookie', admin)
      .expect(400); // paid: kept

    const [log] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'expense.approved'));
    expect(log).toMatchObject({
      entity: 'expense',
      before: { status: 'pending' },
      after: { status: 'approved' },
    });
    expect(log.message).toBe(
      'Electricity expense of 4,200.50 BDT to DESCO approved by Admin.',
    );
  });

  it('staff edit only their own pending expense; the audit row lists what changed', async () => {
    const { body: e } = await submit(staff).expect(201);
    await http()
      .patch(`/api/expenses/${e.id}`)
      .set('Cookie', staff)
      .send({ amount: '4300' })
      .expect(200);
    const [log] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'expense.edited'));
    expect(log.before).toEqual({ amount: '4200.50' });
    expect(log.after).toEqual({ amount: '4300.00' });
    await http()
      .post(`/api/expenses/${e.id}/reject`)
      .set('Cookie', admin)
      .send({ reason: 'Duplicate bill' })
      .expect(200);
    await http()
      .patch(`/api/expenses/${e.id}`)
      .set('Cookie', staff)
      .send({ amount: '1' })
      .expect(403);
  });

  it('soft delete hides the row but keeps it; admin can see and restore it', async () => {
    const { body: e } = await submit(staff).expect(201);
    await http()
      .delete(`/api/expenses/${e.id}`)
      .set('Cookie', staff)
      .expect(403);
    await http()
      .delete(`/api/expenses/${e.id}`)
      .set('Cookie', admin)
      .expect(200);
    expect(
      (await http().get('/api/expenses').set('Cookie', admin)).body.items,
    ).toHaveLength(0);
    expect(await db.select().from(expenses)).toHaveLength(1); // still there
    const deleted = await http()
      .get('/api/expenses?deleted=true')
      .set('Cookie', admin)
      .expect(200);
    expect(deleted.body.items).toHaveLength(1);
    await http()
      .post(`/api/expenses/${e.id}/restore`)
      .set('Cookie', admin)
      .expect(200);
    expect(
      (await http().get('/api/expenses').set('Cookie', admin)).body.items,
    ).toHaveLength(1);
  });

  it('cursor pagination with filters: every row once, newest first', async () => {
    for (let i = 0; i < 7; i++) {
      await submit(admin, {
        category: i % 2 ? 'internet' : 'rent',
        vendor: `Vendor ${i}`,
        dueDate: `2026-12-0${i + 1}`,
      }).expect(201);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await http()
        .get(`/api/expenses?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
        .set('Cookie', admin)
        .expect(200);
      seen.push(...res.body.items.map((x: { vendor: string }) => x.vendor));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual([
      'Vendor 6',
      'Vendor 5',
      'Vendor 4',
      'Vendor 3',
      'Vendor 2',
      'Vendor 1',
      'Vendor 0',
    ]);

    const internet = await http()
      .get('/api/expenses?category=internet')
      .set('Cookie', admin)
      .expect(200);
    expect(internet.body.items).toHaveLength(3);
    const ranged = await http()
      .get('/api/expenses?from=2026-12-02&to=2026-12-04')
      .set('Cookie', admin)
      .expect(200);
    expect(ranged.body.items.map((x: { vendor: string }) => x.vendor)).toEqual([
      'Vendor 3',
      'Vendor 2',
      'Vendor 1',
    ]);
    await http()
      .get('/api/expenses?cursor=garbage')
      .set('Cookie', admin)
      .expect(400);
    // Staff see only their own.
    expect(
      (await http().get('/api/expenses').set('Cookie', staff)).body.items,
    ).toHaveLength(0);
  });

  it('recurring bills: a month is created once, however many times it runs', async () => {
    await http()
      .post('/api/recurring-bills')
      .set('Cookie', staff)
      .send({
        category: 'rent',
        vendor: 'Landlord',
        amount: '25000',
        dueDay: 5,
      })
      .expect(403);
    await http()
      .post('/api/recurring-bills')
      .set('Cookie', admin)
      .send({
        category: 'rent',
        vendor: 'Landlord',
        amount: '25000',
        dueDay: 5,
      })
      .expect(201);
    await http()
      .post('/api/recurring-bills')
      .set('Cookie', admin)
      .send({
        category: 'internet',
        vendor: 'Link3',
        amount: '1500',
        dueDay: 10,
      })
      .expect(201);
    const bills = app.get(RecurringBillsService);
    const runs = await Promise.all([
      bills.generate('2027-01-01'),
      bills.generate('2027-01-01'),
      bills.generate('2027-01-01'),
    ]);
    expect(runs.map((r) => r.created).reduce((a, b) => a + b)).toBe(2);
    expect((await bills.generate('2027-02-01')).created).toBe(2);
    const rows = await db.select().from(expenses).orderBy(expenses.dueDate);
    expect(rows.map((r) => [r.vendor, r.dueDate, r.status])).toEqual([
      ['Landlord', '2027-01-05', 'approved'],
      ['Link3', '2027-01-10', 'approved'],
      ['Landlord', '2027-02-05', 'approved'],
      ['Link3', '2027-02-10', 'approved'],
    ]);
  });

  it('bills due within 3 days notify admins once per day', async () => {
    await submit(staff, { dueDate: '2026-12-15' }).expect(201);
    await submit(staff, { dueDate: '2026-12-25', vendor: 'Far away' }).expect(
      201,
    );
    const bills = app.get(RecurringBillsService);
    expect(await bills.notifyDueSoon('2026-12-13')).toBe(1);
    expect(await bills.notifyDueSoon('2026-12-13')).toBe(0); // same day again
    const [n] = await db
      .select()
      .from(notifications)
      .orderBy(desc(notifications.createdAt));
    expect(n).toMatchObject({
      userId: null,
      kind: 'bill.due_soon',
      title: 'Electricity bill due in 2 days',
    });
    const bell = await http()
      .get('/api/notifications')
      .set('Cookie', admin)
      .expect(200);
    expect(bell.body.unread).toBe(1);
    expect(
      (await http().get('/api/notifications').set('Cookie', staff)).body.items,
    ).toHaveLength(0);
  });
});
