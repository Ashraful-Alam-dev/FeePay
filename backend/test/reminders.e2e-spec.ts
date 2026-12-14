import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import { feeReminders, invoices, jobItems, jobs } from '../src/db/schema';
import { InvoicesService } from '../src/invoices/invoices.service';
import { REMINDERS_QUEUE } from '../src/queue/queue.config';
import { FeeRemindersService } from '../src/reminders/fee-reminders.service';
import { SmsSender } from '../src/reminders/sms.sender';
import {
  createTestApp,
  createTestWorker,
  login,
  resetDb,
  resetQueues,
  seedBasics,
} from './helpers';

/** A sender we control: fails the first `failures` sends, records the rest. */
class ScriptedSms extends SmsSender {
  failures = 0;
  sent: { to: string; message: string }[] = [];
  constructor() {
    super({ get: () => 0 } as never);
  }
  async send(to: string, message: string) {
    if (this.failures > 0) {
      this.failures--;
      throw new Error('SMS gateway timeout');
    }
    this.sent.push({ to, message });
  }
}

describe('Fee reminders (step 2)', () => {
  let app: INestApplication;
  let db: Db;
  let svc: FeeRemindersService;
  const sms = new ScriptedSms();
  let seed: Awaited<ReturnType<typeof seedBasics>>;

  beforeAll(async () => {
    ({ app, db } = await createTestApp((b) =>
      b.overrideProvider(SmsSender).useValue(sms),
    ));
    svc = app.get(FeeRemindersService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    await resetQueues(app);
    seed = await seedBasics(db);
    sms.failures = 0;
    sms.sent = [];
    await new InvoicesService(db).generateForPeriod('2026-11-01'); // A-1 and B-1, due 2026-11-10, 1,000 BDT
  });

  const rows = () =>
    db.select().from(feeReminders).orderBy(feeReminders.createdAt);

  it('queues 3 days before, on the due date and 7 days after; never twice', async () => {
    expect((await svc.plan('2026-11-06')).queued).toBe(0); // 4 days before: nothing
    expect((await svc.plan('2026-11-07')).queued).toBe(2); // 3 days before
    expect((await svc.plan('2026-11-07')).queued).toBe(0); // same day again
    expect((await svc.plan('2026-11-09')).queued).toBe(0); // still the "before" window: already sent
    expect((await svc.plan('2026-11-10')).queued).toBe(2); // due date
    expect((await svc.plan('2026-11-16')).queued).toBe(0);
    expect((await svc.plan('2026-11-17')).queued).toBe(2); // 7 days after
    const all = await rows();
    expect(all.map((r) => r.kind).sort()).toEqual([
      'after_7',
      'after_7',
      'before_3',
      'before_3',
      'due_day',
      'due_day',
    ]);
    expect(all.every((r) => r.status === 'queued')).toBe(true);
    expect(all.find((r) => r.kind === 'before_3')!.message).toContain(
      'is due on 10 Nov',
    );
    // The queue holds one job per row.
    const queue = app.get<Queue>(getQueueToken(REMINDERS_QUEUE));
    expect(
      await queue.getJobCountByTypes('waiting', 'prioritized', 'delayed'),
    ).toBe(6);
  });

  it('a missed day catches up: the due-date reminder still goes out 3 days late', async () => {
    expect((await svc.plan('2026-11-13')).queued).toBe(2);
    expect((await rows()).map((r) => r.kind)).toEqual(['due_day', 'due_day']);
  });

  it('paid students and inactive ones get nothing; a paid-meanwhile reminder is skipped', async () => {
    await db
      .update(invoices)
      .set({ status: 'paid', amountPaid: '1000.00' })
      .where(eq(invoices.studentId, seed.studentB.id));
    const { job } = await svc.plan('2026-11-07');
    const [r] = await rows();
    expect(r.studentId).toBe(seed.studentA.id);
    await db
      .update(invoices)
      .set({ status: 'paid', amountPaid: '1000.00' })
      .where(eq(invoices.studentId, seed.studentA.id));
    expect(await svc.deliver(r.id, 1, 3)).toBe('skipped');
    expect(sms.sent).toHaveLength(0);
    expect(
      (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0].status,
    ).toBe('done');
  });

  it('job retry: failing twice then working sends once; a sent reminder is never sent again', async () => {
    await svc.plan('2026-11-07');
    const [r] = await rows();
    sms.failures = 2;
    await expect(svc.deliver(r.id, 1, 3)).rejects.toThrow(
      'SMS gateway timeout',
    );
    await expect(svc.deliver(r.id, 2, 3)).rejects.toThrow(
      'SMS gateway timeout',
    );
    expect((await rows()).find((x) => x.id === r.id)).toMatchObject({
      status: 'queued',
      attempts: 2,
    });
    expect(await svc.deliver(r.id, 3, 3)).toBe('sent');
    expect(await svc.deliver(r.id, 3, 3)).toBe('already'); // a duplicate queue job
    expect(sms.sent).toHaveLength(1);
    expect((await rows()).find((x) => x.id === r.id)).toMatchObject({
      status: 'sent',
      attempts: 3,
      error: null,
    });
  });

  it('after the last attempt it is failed; "Retry failed items" re-queues only those', async () => {
    const { job } = await svc.plan('2026-11-07');
    const [a, b] = await rows();
    await svc.deliver(a.id, 1, 3); // A sent
    sms.failures = 1;
    await expect(svc.deliver(b.id, 3, 3)).rejects.toThrow(); // B: final attempt fails
    const [j] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(j).toMatchObject({
      status: 'failed',
      total: 2,
      processed: 1,
      failed: 1,
    });
    expect(j.error).toContain('1 of 2 reminders failed');

    const admin = await login(app, 'admin@test.local');
    const res = await request(app.getHttpServer())
      .post(`/api/jobs/${job.id}/retry`)
      .set('Cookie', admin)
      .expect(202);
    expect(res.body.status).toBe('running');
    const items = await db
      .select()
      .from(jobItems)
      .where(eq(jobItems.jobId, job.id));
    expect(items.map((i) => [i.ref, i.status]).sort()).toEqual(
      [
        [a.id, 'done'],
        [b.id, 'pending'],
      ].sort(),
    );
    expect((await rows()).find((x) => x.id === b.id)!.status).toBe('queued');
    const queue = app.get<Queue>(getQueueToken(REMINDERS_QUEUE));
    const waiting = await queue.getJobs(['waiting', 'prioritized']);
    expect(
      waiting.filter((w) => w.data.reminderId === b.id).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      waiting.some((w) => w.data.reminderId === a.id && w.id !== `rem-${a.id}`),
    ).toBe(false); // A not re-queued
  });

  it('the outbox is staff-only and lists their batch', async () => {
    await svc.plan('2026-11-07');
    const admin = await login(app, 'admin@test.local');
    const staff = await login(app, 'staff.a@test.local');
    // Fee reminders are the staff's: the admin has no access at all.
    await request(app.getHttpServer())
      .get('/api/reminders')
      .set('Cookie', admin)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/reminders/run')
      .set('Cookie', admin)
      .expect(403);
    const mine = await request(app.getHttpServer())
      .get('/api/reminders')
      .set('Cookie', staff)
      .expect(200);
    expect(mine.body.items.map((r: { batch: string }) => r.batch)).toEqual([
      'A',
    ]);
  });

  it("a staff member's run plans only their own batch", async () => {
    expect((await svc.plan('2026-11-07', null, 'A')).queued).toBe(1);
    expect((await svc.plan('2026-11-07')).queued).toBe(1); // the cron then adds batch B's
  });
});

describe('Fee reminders through the real queue (worker, retries with backoff)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let db: Db;
  const sms = new ScriptedSms();

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await resetDb(db);
    await resetQueues(app);
    worker = await createTestWorker((b) =>
      b.overrideProvider(SmsSender).useValue(sms),
    );
    await seedBasics(db);
    await new InvoicesService(db).generateForPeriod('2026-11-01');
  }, 30_000);
  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('a send failing once is retried by BullMQ and lands as sent; the job ends done', async () => {
    sms.failures = 1;
    const { job } = await app.get(FeeRemindersService).plan('2026-11-07');
    const deadline = Date.now() + 25_000;
    let j = job;
    while (Date.now() < deadline) {
      [j] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      if (j.status === 'done' || j.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(j).toMatchObject({
      status: 'done',
      total: 2,
      processed: 2,
      failed: 0,
      progress: 100,
    });
    const all = await db.select().from(feeReminders);
    expect(all.map((r) => r.status)).toEqual(['sent', 'sent']);
    expect(all.map((r) => r.attempts).sort()).toEqual([1, 2]); // one needed a retry
    expect(sms.sent).toHaveLength(2);
  }, 30_000);
});
