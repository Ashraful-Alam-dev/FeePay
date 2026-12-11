import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { Db } from '../src/db/client';
import {
  cookiesFrom,
  cookieValue,
  createTestApp,
  PASSWORD,
  resetDb,
  seedBasics,
} from './helpers';

describe('Auth: login, cookies, refresh rotation (C2)', () => {
  let app: INestApplication;
  let db: Db;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    await seedBasics(db);
  });
  afterAll(() => app.close());

  it('valid login sets two httpOnly, Secure, SameSite=Lax cookies', async () => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'staff.a@test.local', password: PASSWORD })
      .expect(200);
    expect(res.body.user).toMatchObject({
      email: 'staff.a@test.local',
      role: 'staff',
      batch: 'A',
    });

    const raw = res.headers['set-cookie'] as unknown as string[];
    const access = raw.find((c) => c.startsWith('access_token='))!;
    const refresh = raw.find((c) => c.startsWith('refresh_token='))!;
    for (const c of [access, refresh]) {
      expect(c).toMatch(/HttpOnly/i);
      expect(c).toMatch(/Secure/i);
      expect(c).toMatch(/SameSite=Lax/i);
    }
    expect(refresh).toMatch(/Path=\/api\/auth/); // only sent to the auth routes

    await http()
      .get('/api/auth/me')
      .set('Cookie', cookiesFrom(res))
      .expect(200);
  });

  it('wrong password → 401 with no cookies', async () => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'staff.a@test.local', password: 'wrong' })
      .expect(401);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('no cookie → 401; expired access token → 401', async () => {
    await http().get('/api/students').expect(401);

    const jwt = app.get(JwtService);
    const expired = await jwt.signAsync({
      sub: '00000000-0000-0000-0000-000000000000',
      email: 'x',
      role: 'admin',
      batch: null,
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    await http()
      .get('/api/students')
      .set('Cookie', `access_token=${expired}`)
      .expect(401);
  });

  it('refresh rotates: new cookies work, the old refresh token is now revoked', async () => {
    const loginRes = await http()
      .post('/api/auth/login')
      .send({ email: 'admin@test.local', password: PASSWORD })
      .expect(200);
    const oldRefresh = cookieValue(loginRes, 'refresh_token')!;

    const refreshed = await http()
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${oldRefresh}`)
      .expect(200);
    const newRefresh = cookieValue(refreshed, 'refresh_token')!;
    expect(newRefresh).not.toBe(oldRefresh);
    await http()
      .get('/api/students')
      .set('Cookie', cookiesFrom(refreshed))
      .expect(200);
  });

  it('reusing an old refresh token → 401 and the whole family is revoked (theft)', async () => {
    const loginRes = await http()
      .post('/api/auth/login')
      .send({ email: 'admin@test.local', password: PASSWORD })
      .expect(200);
    const stolen = cookieValue(loginRes, 'refresh_token')!;

    // The real user refreshes: stolen token is now revoked, user holds the new one.
    const r1 = await http()
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${stolen}`)
      .expect(200);
    const current = cookieValue(r1, 'refresh_token')!;

    // The thief replays the old one: rejected, and the whole family is revoked...
    await http()
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${stolen}`)
      .expect(401);
    // ...so the real user's newer token stops working too (both must log in again).
    await http()
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${current}`)
      .expect(401);
  });

  it('logout revokes the refresh token', async () => {
    const loginRes = await http()
      .post('/api/auth/login')
      .send({ email: 'admin@test.local', password: PASSWORD })
      .expect(200);
    const refresh = cookieValue(loginRes, 'refresh_token')!;
    await http()
      .post('/api/auth/logout')
      .set('Cookie', `refresh_token=${refresh}`)
      .expect(204);
    await http()
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${refresh}`)
      .expect(401);
  });
});

describe('Auth: login rate limit (C2)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp()); // fresh app = fresh in-memory throttler counters
  });
  afterAll(() => app.close());

  it('5 attempts per 15 minutes; the 6th gets 429 with Retry-After', async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'nobody@test.local', password: 'x' });
    for (let i = 0; i < 5; i++) await attempt().expect(401);
    const res = await attempt().expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
