import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { students } from '../src/db/schema';
import { createTestApp, login, resetDb, seedBasics } from './helpers';

describe('Students: batch scoping, search, paging (C2)', () => {
  let app: INestApplication;
  let db: Db;
  let seed: Awaited<ReturnType<typeof seedBasics>>;
  let staff: string;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    seed = await seedBasics(db);
    await db.insert(students).values(
      Array.from({ length: 25 }, (_, i) => ({
        studentCode: `A-${100 + i}`,
        name: `Karim ${i}`,
        batch: 'A',
        guardianPhone: '01700000099',
        feePlanId: seed.plan.id,
      })),
    );
    staff = await login(app, 'staff.a@test.local');
    admin = await login(app, 'admin@test.local');
  });
  afterAll(() => app.close());

  it('batch A staff gets 404 for a batch B student (filtered in SQL, not hidden)', async () => {
    await http()
      .get(`/api/students/${seed.studentB.id}`)
      .set('Cookie', staff)
      .expect(404);
    await http()
      .get(`/api/students/${seed.studentB.id}/invoices`)
      .set('Cookie', staff)
      .expect(404);
    await http()
      .get(`/api/students/${seed.studentA.id}`)
      .set('Cookie', staff)
      .expect(200);
    await http()
      .get(`/api/students/${seed.studentB.id}`)
      .set('Cookie', admin)
      .expect(200);
  });

  it('staff list contains only batch A; admin sees all', async () => {
    const s = await http()
      .get('/api/students?pageSize=100')
      .set('Cookie', staff)
      .expect(200);
    expect(s.body.total).toBe(26);
    expect(s.body.items.every((x: { batch: string }) => x.batch === 'A')).toBe(
      true,
    );
    const a = await http()
      .get('/api/students?pageSize=100')
      .set('Cookie', admin)
      .expect(200);
    expect(a.body.total).toBe(27);
  });

  it('search by name prefix or code prefix, case-insensitive; staff search never leaks batch B', async () => {
    const byName = await http()
      .get('/api/students?q=rAfI')
      .set('Cookie', admin)
      .expect(200);
    expect(
      byName.body.items.map((x: { studentCode: string }) => x.studentCode),
    ).toEqual(['A-1']);
    const byCode = await http()
      .get('/api/students?q=a-10')
      .set('Cookie', admin)
      .expect(200);
    expect(byCode.body.total).toBe(10); // A-100 … A-109
    const leak = await http()
      .get('/api/students?q=nusrat')
      .set('Cookie', staff)
      .expect(200);
    expect(leak.body.total).toBe(0);
  });

  it('server-side pagination', async () => {
    const p2 = await http()
      .get('/api/students?page=2&pageSize=10')
      .set('Cookie', staff)
      .expect(200);
    expect(p2.body).toMatchObject({ page: 2, pageSize: 10, total: 26 });
    expect(p2.body.items).toHaveLength(10);
    await http()
      .get('/api/students?pageSize=500')
      .set('Cookie', staff)
      .expect(400);
  });

  it('only admin creates, edits and deactivates students', async () => {
    const body = {
      studentCode: 'C-1',
      name: 'Tanvir',
      batch: 'C',
      guardianPhone: '01800000000',
      feePlanId: seed.plan.id,
    };
    await http()
      .post('/api/students')
      .set('Cookie', staff)
      .send(body)
      .expect(403);
    const created = await http()
      .post('/api/students')
      .set('Cookie', admin)
      .send(body)
      .expect(201);
    await http()
      .post('/api/students')
      .set('Cookie', admin)
      .send(body)
      .expect(409);
    await http()
      .patch(`/api/students/${created.body.id}`)
      .set('Cookie', admin)
      .send({ name: 'Tanvir H' })
      .expect(200);
    const off = await http()
      .post(`/api/students/${created.body.id}/deactivate`)
      .set('Cookie', admin)
      .expect(200);
    expect(off.body.status).toBe('inactive');
    await http()
      .post(`/api/students/${created.body.id}/activate`)
      .set('Cookie', staff)
      .expect(403);
    const on = await http()
      .post(`/api/students/${created.body.id}/activate`)
      .set('Cookie', admin)
      .expect(200);
    expect(on.body.status).toBe('active');
  });
});
