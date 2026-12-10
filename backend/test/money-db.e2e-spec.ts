import { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../src/db/client';
import {
  feePlans,
  invoices,
  payments,
  students,
  users,
} from '../src/db/schema';
import { sumMoney, toMoneyString } from '../src/money/money';
import { createTestApp, resetDb } from './helpers';

/** The Postgres error behind a failed Drizzle query (Drizzle wraps it in `cause`). */
function pgError(err: unknown): { code?: string; constraint?: string } {
  const e = err as { cause?: { code?: string; constraint?: string } };
  return e.cause ?? (err as { code?: string; constraint?: string });
}

describe('Money in the database', () => {
  let app: INestApplication;
  let db: Db;
  let invoiceId: string;
  let userId: string;

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(db);
    const [plan] = await db
      .insert(feePlans)
      .values({
        name: 'Standard',
        amount: '1000.00',
        dueDay: 10,
        lateFee: '100.00',
      })
      .returning();
    const [user] = await db
      .insert(users)
      .values({ email: 'admin@test', passwordHash: 'x', role: 'admin' })
      .returning();
    const [student] = await db
      .insert(students)
      .values({
        studentCode: 'S-1',
        name: 'Rafi',
        batch: 'A',
        guardianPhone: '01700000000',
        feePlanId: plan.id,
      })
      .returning();
    const [invoice] = await db
      .insert(invoices)
      .values({
        studentId: student.id,
        period: '2026-12-01',
        amountDue: '1000.00',
        dueDate: '2026-12-10',
      })
      .returning();
    invoiceId = invoice.id;
    userId = user.id;
  });

  const pay = (amount: string, key: string) =>
    db
      .insert(payments)
      .values({
        invoiceId,
        amount,
        method: 'cash',
        idempotencyKey: key,
        recordedBy: userId,
      });

  it('stores money exactly and sums it exactly in SQL and in code', async () => {
    await pay('333.33', 'k1');
    await pay('333.33', 'k2');
    await pay('333.33', 'k3');

    const { rows } = await db.execute<{ total: string }>(
      sql`select sum(amount) as total from payments where invoice_id = ${invoiceId}`,
    );
    // node-postgres returns numeric as a string: no float ever touches the value.
    expect(rows[0].total).toBe('999.99');

    const stored = await db.select({ amount: payments.amount }).from(payments);
    expect(toMoneyString(sumMoney(stored.map((p) => p.amount)))).toBe('999.99');
  });

  it('rejects a negative payment (CHECK amount > 0)', async () => {
    const err = await pay('-50.00', 'neg').catch((e: unknown) => e);
    expect(pgError(err)).toMatchObject({
      code: '23514',
      constraint: 'payments_amount_positive',
    });
  });

  it('rejects a zero payment', async () => {
    const err = await pay('0.00', 'zero').catch((e: unknown) => e);
    expect(pgError(err).constraint).toBe('payments_amount_positive');
  });

  it('rejects an overpaid invoice (amount_paid <= amount_due + late_fee)', async () => {
    const err = await db
      .update(invoices)
      .set({ amountPaid: '1000.01' })
      .where(eq(invoices.id, invoiceId))
      .catch((e: unknown) => e);
    expect(pgError(err)).toMatchObject({
      code: '23514',
      constraint: 'invoices_not_overpaid',
    });
  });

  it('allows paying exactly the amount due plus the late fee', async () => {
    await db
      .update(invoices)
      .set({ lateFee: '100.00', amountPaid: '1100.00' })
      .where(eq(invoices.id, invoiceId));
    const [row] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, invoiceId));
    expect(row.amountPaid).toBe('1100.00');
  });
});
