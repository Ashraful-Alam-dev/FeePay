import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Db } from '../src/db/client';
import {
  auditLog,
  jobItems,
  jobs,
  payrollRuns,
  payslips,
} from '../src/db/schema';
import { Mail, Mailer } from '../src/payroll/mailer';
import { PayrollService } from '../src/payroll/payroll.service';
import {
  createTestApp,
  login,
  resetDb,
  resetQueues,
  seedBasics,
} from './helpers';

/** A mailer we control: fails the first `failures` sends, records the rest. */
class ScriptedMailer {
  failures = 0;
  sent: Mail[] = [];
  async send(mail: Mail) {
    if (this.failures > 0) {
      this.failures--;
      throw new Error('Brevo answered 503: try later');
    }
    this.sent.push(mail);
    return { messageId: `m-${this.sent.length}` };
  }
}

const MONTH = '2026-11';
const PERIOD = '2026-11-01';

describe('Payroll (step 3)', () => {
  let app: INestApplication;
  let db: Db;
  let svc: PayrollService;
  let admin: string;
  const mailer = new ScriptedMailer();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, db } = await createTestApp((b) =>
      b.overrideProvider(Mailer).useValue(mailer),
    ));
    svc = app.get(PayrollService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(db);
    await resetQueues(app);
    await seedBasics(db);
    mailer.failures = 0;
    mailer.sent = [];
    admin = await login(app, 'admin@test.local');
  });

  async function people() {
    const add = (body: object) =>
      http().post('/api/employees').set('Cookie', admin).send(body).expect(201);
    const fixed = await add({
      name: 'Kamal Uddin',
      email: 'kamal@example.com',
      designation: 'Head teacher',
      salaryType: 'fixed',
      rate: '30000',
    });
    const perClass = await add({
      name: 'Farhana Rahman',
      email: 'farhana@example.com',
      designation: 'Chemistry',
      salaryType: 'per_class',
      rate: '600',
    });
    return {
      fixed: fixed.body.id as string,
      perClass: perClass.body.id as string,
    };
  }

  /** Run the calculation the worker would run, synchronously. */
  async function runAndCalculate(key = 'run-key-0001') {
    const res = await http()
      .post(`/api/payroll/runs/${MONTH}/run`)
      .set('Cookie', admin)
      .set('idempotency-key', key)
      .expect(202);
    await svc.calculate(res.body.job.id, res.body.run.id);
    return res.body as { job: { id: string }; run: { id: string } };
  }

  it('calculates each payslip from the sheet and makes its PDF', async () => {
    const e = await people();
    await http()
      .post(`/api/payroll/runs/${MONTH}/draft`)
      .set('Cookie', admin)
      .expect(200);
    await http()
      .patch(`/api/payroll/runs/${MONTH}/entries/${e.perClass}`)
      .set('Cookie', admin)
      .send({ classes: 18, bonus: '500' })
      .expect(200);
    await http()
      .patch(`/api/payroll/runs/${MONTH}/entries/${e.fixed}`)
      .set('Cookie', admin)
      .send({ advance: '5000', deduction: '250.50' })
      .expect(200);

    const { job } = await runAndCalculate();
    const sheet = await http()
      .get(`/api/payroll/runs/${MONTH}`)
      .set('Cookie', admin)
      .expect(200);
    expect(sheet.body.run).toMatchObject({
      status: 'review',
      totalGross: '41300.00',
      totalNet: '36049.50',
    });
    const byName = Object.fromEntries(
      sheet.body.rows.map(
        (r: { employee: { name: string }; payslip: unknown }) => [
          r.employee.name,
          r.payslip,
        ],
      ),
    );
    expect(byName['Farhana Rahman']).toMatchObject({
      base: '10800.00',
      bonus: '500.00',
      net: '11300.00',
      status: 'generated',
      hasPdf: true,
    });
    expect(byName['Kamal Uddin']).toMatchObject({
      base: '30000.00',
      net: '24749.50',
    });
    expect(
      (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0],
    ).toMatchObject({ status: 'done', processed: 2 });

    const pdf = await http()
      .get(`/api/payroll/payslips/${byName['Kamal Uddin'].id}/pdf`)
      .set('Cookie', admin)
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
  });

  it('idempotent: one run per month; the same key returns the same job; a second run updates, never duplicates', async () => {
    await people();
    const first = await http()
      .post(`/api/payroll/runs/${MONTH}/run`)
      .set('Cookie', admin)
      .set('idempotency-key', 'same-key-1234')
      .expect(202);
    const again = await http()
      .post(`/api/payroll/runs/${MONTH}/run`)
      .set('Cookie', admin)
      .set('idempotency-key', 'same-key-1234')
      .expect(202);
    expect(again.body.job.id).toBe(first.body.job.id);
    // A different key while it is still calculating: still the same job.
    const other = await http()
      .post(`/api/payroll/runs/${MONTH}/run`)
      .set('Cookie', admin)
      .set('idempotency-key', 'other-key-123')
      .expect(202);
    expect(other.body.job.id).toBe(first.body.job.id);
    await http()
      .post(`/api/payroll/runs/${MONTH}/run`)
      .set('Cookie', admin)
      .expect(400); // no key

    await svc.calculate(first.body.job.id, first.body.run.id);
    await runAndCalculate('rerun-key-123'); // review → run again
    expect(await db.select().from(payrollRuns)).toHaveLength(1);
    expect(await db.select().from(payslips)).toHaveLength(2);
  });

  it('a payslip that cannot be paid fails alone; fixing the sheet and retrying finishes the job', async () => {
    const e = await people();
    await http()
      .post(`/api/payroll/runs/${MONTH}/draft`)
      .set('Cookie', admin)
      .expect(200);
    await http()
      .patch(`/api/payroll/runs/${MONTH}/entries/${e.perClass}`)
      .set('Cookie', admin)
      .send({ classes: 1, advance: '1000' })
      .expect(200);
    const { job, run } = await runAndCalculate();
    const [j] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(j).toMatchObject({ status: 'failed', processed: 1, failed: 1 });
    expect((await db.select().from(payrollRuns))[0].status).toBe('draft');

    await http()
      .patch(`/api/payroll/runs/${MONTH}/entries/${e.perClass}`)
      .set('Cookie', admin)
      .send({ advance: '0' })
      .expect(200);
    await http()
      .post(`/api/jobs/${job.id}/retry`)
      .set('Cookie', admin)
      .expect(202);
    const pending = await db
      .select()
      .from(jobItems)
      .where(eq(jobItems.jobId, job.id));
    expect(
      pending.filter((i) => i.status === 'pending').map((i) => i.ref),
    ).toEqual([e.perClass]);
    await svc.calculate(job.id, run.id, [e.perClass]);
    expect(
      (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0].status,
    ).toBe('done');
    expect((await db.select().from(payrollRuns))[0].status).toBe('review');
  });

  it('send: emails each payslip once, retries a failed send, and locks the month', async () => {
    await people();
    await runAndCalculate();
    const res = await http()
      .post(`/api/payroll/runs/${MONTH}/send`)
      .set('Cookie', admin)
      .set('idempotency-key', 'send-key-0001')
      .send({})
      .expect(202);
    const jobId = res.body.job.id as string;
    const slips = await db.select().from(payslips);

    mailer.failures = 1;
    await expect(svc.emailOne(jobId, slips[0].id, 1, 3)).rejects.toThrow('503'); // try 1 fails
    expect(await svc.emailOne(jobId, slips[0].id, 2, 3)).toBe('sent'); // try 2 works
    expect(await svc.emailOne(jobId, slips[0].id, 3, 3)).toBe('already'); // duplicate job: not sent twice
    expect(await svc.emailOne(jobId, slips[1].id, 1, 3)).toBe('sent');
    expect(mailer.sent).toHaveLength(2);
    expect(mailer.sent[0].attachment?.content.subarray(0, 4).toString()).toBe(
      '%PDF',
    );

    expect((await db.select().from(payrollRuns))[0].status).toBe('completed');
    await http()
      .post(`/api/payroll/runs/${MONTH}/run`)
      .set('Cookie', admin)
      .set('idempotency-key', 'late-key-0001')
      .expect(409);
    await http()
      .patch(`/api/payroll/runs/${MONTH}/entries/${slips[0].employeeId}`)
      .set('Cookie', admin)
      .send({ bonus: '1' })
      .expect(409);
  });

  it('salary changes are audited with before and after; staff cannot see payroll', async () => {
    const e = await people();
    await http()
      .patch(`/api/employees/${e.fixed}`)
      .set('Cookie', admin)
      .send({ rate: '32000' })
      .expect(200);
    const [row] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'employee.salary_changed'));
    expect(row).toMatchObject({
      entity: 'employee',
      before: { rate: '30000.00' },
      after: { rate: '32000.00' },
    });
    const staff = await login(app, 'staff.a@test.local');
    await http().get('/api/employees').set('Cookie', staff).expect(403);
    await http()
      .get(`/api/payroll/runs/${PERIOD.slice(0, 7)}`)
      .set('Cookie', staff)
      .expect(403);
  });
});
