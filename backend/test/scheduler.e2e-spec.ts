import { AuditService } from '../src/audit/audit.service';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../src/db/client';
import { invoices, jobRuns, ledgerEntries, remindersLog } from '../src/db/schema';
import { InvoicesService } from '../src/invoices/invoices.service';
import { SCHEDULED_QUEUE } from '../src/queue/queue.config';
import { CronService } from '../src/scheduler/cron.service';
import { JobRunsService } from '../src/scheduler/job-runs.service';
import { LateFeesService } from '../src/scheduler/late-fees.service';
import { ReminderSender } from '../src/scheduler/reminder.sender';
import { RemindersService } from '../src/scheduler/reminders.service';
import { ScheduledProcessor } from '../src/scheduler/scheduled.processor';
import { dueSoonJob, invoicesJob, lateFeesJob, remindersJob } from '../src/scheduler/scheduled-jobs';
import type { Reminder } from '../src/scheduler/reminder.sender';
import { createTestApp, login, resetDb, resetQueues, seedBasics } from './helpers';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/** Tests never wait for real time: every job gets a fixed date. */
describe('Scheduled jobs: late fees, reminders, job_runs, cron keys (C4)', () => {
  let app: INestApplication;
  let db: Db;
  let invoicesSvc: InvoicesService;
  let lateFees: LateFeesService;
  let runs: JobRunsService;
  let seed: Awaited<ReturnType<typeof seedBasics>>;

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    invoicesSvc = new InvoicesService(db);
    lateFees = new LateFeesService(db);
    runs = new JobRunsService(db);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    seed = await seedBasics(db);
    await invoicesSvc.generateForPeriod('2026-11-01'); // due 2026-11-10, 1,000 BDT + 100 late fee
  });

  const lateFeeRows = () => db.select().from(ledgerEntries).where(eq(ledgerEntries.type, 'late_fee'));

  it('"today" is the Dhaka date: 2026-12-09T19:30Z is already 2026-12-10', () => {
    const now = new Date('2026-12-09T19:30:00Z');
    expect(lateFeesJob(now)).toEqual({ name: 'apply-late-fees', data: { today: '2026-12-10' }, jobId: 'late-fees-2026-12-10' });
    expect(remindersJob(now).jobId).toBe('reminders-2026-12-10');
    expect(dueSoonJob(now)).toEqual({ name: 'due-soon-reminders', data: { today: '2026-12-10' }, jobId: 'due-soon-2026-12-10' });
    expect(invoicesJob(new Date('2026-11-30T18:30:00Z')).jobId).toBe('invoices-2026-12'); // 00:30 Dec 1 in Dhaka
  });

  it('the date comes from the payload, so the DB session time zone (UTC on Neon) does not matter', async () => {
    const { rows } = await db.execute<{ tz: string }>(sql`SELECT current_setting('TimeZone') AS tz`);
    expect(['GMT', 'UTC', 'Etc/UTC']).toContain(rows[0].tz);
    // Due 2026-11-10. At 2026-11-10T19:30Z the UTC date is still the 10th (not late),
    // but in Dhaka it is already 01:30 on the 11th: the fee is due.
    const { today } = lateFeesJob(new Date('2026-11-10T19:30:00Z')).data as { today: string };
    expect((await lateFees.apply(today)).updated).toBe(2);
  });

  it('late fees: running twice adds the fee once', async () => {
    expect((await lateFees.apply('2026-11-10')).updated).toBe(0); // due today is not late yet
    expect((await lateFees.apply('2026-11-11')).updated).toBe(2);
    expect((await lateFees.apply('2026-11-11')).updated).toBe(0);
    expect((await lateFees.apply('2026-11-12')).updated).toBe(0);
    const rows = await lateFeeRows();
    expect(rows.map((r) => r.amount)).toEqual(['100.00', '100.00']);
    const [inv] = await db.select().from(invoices).where(eq(invoices.studentId, seed.studentA.id));
    expect(inv).toMatchObject({ status: 'overdue', lateFee: '100.00' });
  });

  it('a partial payment on an overdue invoice keeps it overdue; no second fee is added', async () => {
    await lateFees.apply('2026-11-11');
    const [inv] = await db.select().from(invoices).where(eq(invoices.studentId, seed.studentA.id));
    const staff = await login(app, 'staff.a@test.local');
    const pay = (amount: string) =>
      request(app.getHttpServer())
        .post('/api/payments')
        .set('Cookie', staff)
        .set('Idempotency-Key', randomUUID())
        .send({ invoiceId: inv.id, amount, method: 'nagad' });

    expect((await pay('400').expect(201)).body.invoice).toMatchObject({ status: 'overdue', remaining: '700.00' });
    await lateFees.apply('2026-11-12');
    expect(await lateFeeRows()).toHaveLength(2); // still one per invoice
    expect((await pay('700').expect(201)).body.invoice).toMatchObject({ status: 'paid', remaining: '0.00' });
  });

  it('reminders: a sender failing once → exactly one row after the retry; a 3rd run sends nothing', async () => {
    await lateFees.apply('2026-11-11'); // 2 overdue invoices
    let calls = 0;
    const flaky = new (class extends ReminderSender {
      async send() {
        calls += 1;
        if (calls === 1) throw new Error('SMS gateway timeout');
      }
    })();
    const reminders = new RemindersService(db, flaky);

    await expect(reminders.send('2026-11-11')).rejects.toThrow('SMS gateway timeout');
    expect(await db.select().from(remindersLog)).toHaveLength(0); // rolled back with the failed send

    expect((await reminders.send('2026-11-11')).sent).toBe(2); // the retry
    expect((await reminders.send('2026-11-11')).sent).toBe(0); // a duplicate run
    expect(await db.select().from(remindersLog)).toHaveLength(2);
    expect((await reminders.send('2026-11-12')).sent).toBe(2); // next day: new reminders
  });

  it('due-soon reminders: only invoices due in exactly 3 days, once per day, never paid ones', async () => {
    const sent: Reminder[] = [];
    const sender = new (class extends ReminderSender {
      async send(r: Reminder) {
        sent.push(r);
      }
    })();
    const reminders = new RemindersService(db, sender);
    // The invoices are due 2026-11-10.
    expect((await reminders.sendDueSoon('2026-11-06')).sent).toBe(0); // 4 days ahead: too early
    await db.update(invoices).set({ status: 'paid' }).where(eq(invoices.studentId, seed.studentB.id));
    expect((await reminders.sendDueSoon('2026-11-07')).sent).toBe(1); // B already paid
    expect(sent).toEqual([expect.objectContaining({ studentName: seed.studentA.name, dueDate: '2026-11-10', balance: '1000.00' })]);
    expect((await reminders.sendDueSoon('2026-11-07')).sent).toBe(0); // a duplicate run
    expect((await reminders.sendDueSoon('2026-11-08')).sent).toBe(0); // 2 days ahead: no longer matches

    const processor = new ScheduledProcessor(invoicesSvc, lateFees, reminders, runs, new AuditService(db));
    const job = { name: 'due-soon-reminders', data: { today: '2026-10-07' }, id: 'due-soon-2026-10-07', attemptsMade: 0 } as unknown as Job;
    expect(await processor.process(job)).toBe(0); // nothing due on 2026-10-10
    const [run] = await db.select().from(jobRuns);
    expect(run).toMatchObject({ name: 'due-soon-reminders', runKey: 'due-soon-2026-10-07', status: 'done', rowsAffected: 0 });
  });

  it('processor: one job_runs row per attempt, failed attempts recorded', async () => {
    const reminders = new RemindersService(db, new ReminderSender());
    const processor = new ScheduledProcessor(invoicesSvc, lateFees, reminders, runs, new AuditService(db));
    const job = (name: string, data: object, jobId: string, attemptsMade = 0) =>
      ({ name, data, id: jobId, attemptsMade }) as unknown as Job;

    expect(await processor.process(job('generate-invoices', { period: '2026-12-01' }, 'invoices-2026-12'))).toBe(2);
    expect(await processor.process(job('generate-invoices', { period: '2026-12-01' }, 'invoices-2026-12', 1))).toBe(0);

    const broken = new ScheduledProcessor(
      invoicesSvc,
      { apply: () => Promise.reject(new Error('db timeout')) } as unknown as LateFeesService,
      reminders,
      runs,
      new AuditService(db),
    );
    await expect(broken.process(job('apply-late-fees', { today: '2026-12-11' }, 'late-fees-2026-12-11'))).rejects.toThrow();

    const rows = await db.select().from(jobRuns).orderBy(jobRuns.startedAt);
    expect(rows.map((r) => [r.runKey, r.attempt, r.status, r.rowsAffected])).toEqual([
      ['invoices-2026-12', 1, 'done', 2],
      ['invoices-2026-12', 2, 'done', 0],
      ['late-fees-2026-12-11', 1, 'failed', null],
    ]);
    expect(rows[2].error).toBe('db timeout');
  });

  it('cron firing twice (two workers) adds one job per run key', async () => {
    await resetQueues(app);
    const queue = app.get<Queue>(getQueueToken(SCHEDULED_QUEUE));
    const cron = new CronService(queue);
    const now = new Date('2026-12-10T19:00:00Z'); // 01:00 Dhaka on Dec 11
    await cron.add(lateFeesJob(now));
    await cron.add(lateFeesJob(now));
    const counts = await queue.getJobCounts();
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(1);
    expect(await queue.getJob('late-fees-2026-12-11')).toBeDefined();
    await resetQueues(app);
  });
});
