// Seed: 2 fee plans, an admin, one staff user per batch (A, B, C), 38 students with
// unique names (2 inactive), and three months of invoices with payments, so the
// dashboard and the staff performance page have something to show. Each batch pays
// at a different rate, so the staff ranking is easy to read.
// Safe to run twice: existing rows are left alone (ON CONFLICT DO NOTHING), and the
// invoice history is only written into an empty invoices table.
// `npm run db:seed -- --fresh` empties every table first (dev data only, never production).
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password';
import { createDb } from './client';
import { dhakaMonthStart, dhakaToday } from '../common/dates';
import {
  employees,
  expenses,
  feePlans,
  invoices,
  recurringBills,
  ledgerEntries,
  payments,
  students,
  users,
} from './schema';

// Every name appears once, so search results are easy to tell apart.
type Batch = 'A' | 'B' | 'C';
const STUDENTS: [name: string, batch: Batch, premium?: true][] = [
  ['Rafi Ahmed', 'A'],
  ['Nusrat Jahan', 'A', true],
  ['Tanvir Hasan', 'A'],
  ['Sadia Islam', 'A'],
  ['Arif Chowdhury', 'A', true],
  ['Mim Akter', 'A'],
  ['Shakib Rahman', 'A'],
  ['Farhana Yasmin', 'A'],
  ['Imran Hossain', 'A', true],
  ['Tasnim Ferdous', 'A'],
  ['Mahmudul Karim', 'A'],
  ['Riya Das', 'A'],
  ['Sabbir Alam', 'A'],
  ['Lamia Sultana', 'A', true],
  ['Jubayer Siddique', 'A'],
  ['Anika Tabassum', 'B'],
  ['Rakib Uddin', 'B', true],
  ['Sumaiya Khatun', 'B'],
  ['Mehedi Hasan', 'B'],
  ['Tahmina Begum', 'B'],
  ['Nayeem Mollah', 'B', true],
  ['Priya Saha', 'B'],
  ['Fahim Shahriar', 'B'],
  ['Ishrat Zahan', 'B'],
  ['Kamrul Islam', 'B'],
  ['Moumita Roy', 'B', true],
  ['Ashik Mahmud', 'B'],
  ['Jannatul Ferdous', 'B'],
  ['Rifat Kabir', 'B'],
  ['Orpita Paul', 'B'],
  ['Zarif Hossain', 'C'],
  ['Maliha Noor', 'C', true],
  ['Sajid Karim', 'C'],
  ['Nabila Haque', 'C'],
  ['Towhid Alam', 'C'],
  ['Sharmin Akter', 'C', true],
  ['Rezaul Bari', 'C'],
  ['Puja Ghosh', 'C'],
];

// Left inactive: they keep their code but get no invoices (try "Activate" on them).
const INACTIVE = new Set(['Kamrul Islam', 'Puja Ghosh']);

const STAFF: { email: string; batch: Batch }[] = [
  { email: 'staff.a@feepay.com', batch: 'A' },
  { email: 'staff.b@feepay.com', batch: 'B' },
  { email: 'staff.c@feepay.com', batch: 'C' },
];

// Share of invoices paid in full per batch. Most fees get paid (a running institute),
// but each batch collects a bit differently, so the staff ranking is easy to read.
const PAY_RATE: Record<Batch, number> = { A: 0.95, B: 0.85, C: 0.65 };

/** Small seeded random generator, so every fresh seed gives the same data. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "2026-12-01" plus n months (n may be negative). */
function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}

/** A moment on that Dhaka day, at the given hour (Dhaka is UTC+6). */
const dhakaAt = (day: string, hour: number) =>
  new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+06:00`);
const dayOf = (period: string, day: number) =>
  `${period.slice(0, 8)}${String(day).padStart(2, '0')}`;
const tk = (n: number) => `${n}.00`;

async function main() {
  process.loadEnvFile('.env');
  const { DATABASE_URL, SEED_ADMIN_PASSWORD, SEED_STAFF_PASSWORD } =
    process.env;
  if (!DATABASE_URL || !SEED_ADMIN_PASSWORD || !SEED_STAFF_PASSWORD) {
    throw new Error(
      'DATABASE_URL, SEED_ADMIN_PASSWORD and SEED_STAFF_PASSWORD must be set in backend/.env',
    );
  }
  const { db, pool } = createDb(DATABASE_URL);
  try {
    if (process.argv.includes('--fresh')) {
      await db.execute(sql`
        TRUNCATE users, refresh_tokens, fee_plans, students, invoices, payments,
                 ledger_entries, import_jobs, reminders_log, job_runs, audit_log,
                 jobs, job_items, notifications, expenses, expense_files, recurring_bills,
                 fee_reminders, employees, payroll_runs, payroll_entries, payslips, refunds
        RESTART IDENTITY CASCADE
      `);
      console.log('[seed] --fresh: all tables emptied');
    }

    await db
      .insert(feePlans)
      .values([
        {
          name: 'Monthly Standard',
          amount: '2000.00',
          dueDay: 10,
          lateFee: '200.00',
        },
        {
          name: 'Monthly Premium',
          amount: '3500.00',
          dueDay: 10,
          lateFee: '300.00',
        },
      ])
      .onConflictDoNothing({ target: feePlans.name });
    const plans = await db.select().from(feePlans);
    const planId = (name: string) => plans.find((p) => p.name === name)!.id;

    const people = await db
      .insert(users)
      .values([
        {
          email: 'admin@feepay.com',
          passwordHash: await hashPassword(SEED_ADMIN_PASSWORD),
          role: 'admin',
          batch: null,
        },
        ...(await Promise.all(
          STAFF.map(async (s) => ({
            email: s.email,
            passwordHash: await hashPassword(SEED_STAFF_PASSWORD),
            role: 'staff' as const,
            batch: s.batch,
          })),
        )),
      ])
      .onConflictDoNothing({ target: users.email })
      .returning({ email: users.email });
    console.log(
      `[seed] users inserted: ${people.map((u) => u.email).join(', ') || 'none (already there)'}`,
    );

    const added = await db
      .insert(students)
      .values(
        STUDENTS.map(([name, batch, premium], i) => ({
          studentCode: `S-${String(i + 1).padStart(4, '0')}`,
          name,
          batch,
          guardianPhone: `0171${String(1000000 + i * 7919).slice(-7)}`,
          feePlanId: planId(premium ? 'Monthly Premium' : 'Monthly Standard'),
          status: INACTIVE.has(name)
            ? ('inactive' as const)
            : ('active' as const),
        })),
      )
      .onConflictDoNothing({ target: students.studentCode })
      .returning({ id: students.id });
    console.log(`[seed] students inserted: ${added.length}`);

    await seedHistory(db);
    await seedFinance(db);
  } finally {
    await pool.end();
  }
}

/**
 * Three months of tuition (two months ago up to this month) for every active student,
 * plus a few exam and transport fees. Payments are recorded by the batch's staff user
 * on realistic dates; anything still unpaid after its due date is overdue with the
 * plan's late fee, the same way the nightly job would leave it. Every change has its
 * ledger row, so balances on the student page add up.
 */
async function seedHistory(db: ReturnType<typeof createDb>['db']) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(invoices);
  if (n > 0) {
    console.log('[seed] invoices: already there, history skipped');
    return;
  }

  const rand = mulberry32(20261211);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const today = dhakaToday();
  const todayDay = Number(today.slice(8, 10));
  const thisMonth = dhakaMonthStart();
  const months = [
    addMonths(thisMonth, -2),
    addMonths(thisMonth, -1),
    thisMonth,
  ];

  const staffByBatch = new Map(
    (
      await db
        .select({ id: users.id, batch: users.batch })
        .from(users)
        .where(eq(users.role, 'staff'))
    ).map((u) => [u.batch, u.id]),
  );
  const roster = await db
    .select({
      id: students.id,
      batch: students.batch,
      amount: feePlans.amount,
      dueDay: feePlans.dueDay,
      lateFee: feePlans.lateFee,
    })
    .from(students)
    .innerJoin(feePlans, eq(feePlans.id, students.feePlanId))
    .where(eq(students.status, 'active'))
    .orderBy(students.studentCode);

  let invoiceCount = 0;
  let paymentCount = 0;
  await db.transaction(async (tx) => {
    for (const [mi, period] of months.entries()) {
      const isCurrent = period === thisMonth;
      // Days of this month that have already happened (payments can't be in the future).
      const lastDay = isCurrent ? Math.max(1, todayDay - 1) : 28;

      for (const [si, s] of roster.entries()) {
        const batch = s.batch as Batch;
        const recorder = staffByBatch.get(batch);
        const fees: {
          feeType: 'tuition' | 'exam' | 'transport';
          title: string | null;
          amount: number;
          dueDay: number;
          lateFee: number;
        }[] = [
          {
            feeType: 'tuition',
            title: null,
            amount: Number(s.amount),
            dueDay: s.dueDay,
            lateFee: Number(s.lateFee),
          },
        ];
        if (mi === 1 && si % 3 === 0)
          fees.push({
            feeType: 'exam',
            title: 'Mid-term exam',
            amount: 500,
            dueDay: 20,
            lateFee: 0,
          });
        if (mi === 2 && si % 4 === 1)
          fees.push({
            feeType: 'transport',
            title: 'Bus fare',
            amount: 800,
            dueDay: 25,
            lateFee: 0,
          });

        for (const fee of fees) {
          const dueDate = dayOf(period, fee.dueDay);
          const pastDue = dueDate < today;
          const [inv] = await tx
            .insert(invoices)
            .values({
              studentId: s.id,
              period,
              feeType: fee.feeType,
              title: fee.title,
              amountDue: tk(fee.amount),
              dueDate,
              createdAt: dhakaAt(period, 9),
            })
            .returning({ id: invoices.id });
          invoiceCount++;
          await tx.insert(ledgerEntries).values({
            studentId: s.id,
            invoiceId: inv.id,
            type: 'invoice',
            amount: tk(fee.amount),
            balanceAfter: tk(fee.amount),
            createdAt: dhakaAt(period, 9),
          });

          const r = rand();
          // Older months are mostly settled; this month is still coming in.
          const rate = Math.min(
            0.98,
            PAY_RATE[batch] * (isCurrent ? 0.85 : 1) + (mi === 0 ? 0.05 : 0),
          );
          const outcome =
            r < rate ? 'full' : r < rate + 0.2 ? 'partial' : 'none';
          const onTimeDays = Math.min(fee.dueDay - 1, lastDay);
          // A few pay late (after the due date), and then also pay the late fee.
          const late =
            outcome === 'full' &&
            pastDue &&
            rand() < 0.2 &&
            fee.lateFee > 0 &&
            lastDay > fee.dueDay;
          let owed = fee.amount;
          let paid = 0;
          let lateFee = 0;

          const addLateFee = async () => {
            lateFee = fee.lateFee;
            owed += lateFee;
            await tx.insert(ledgerEntries).values({
              studentId: s.id,
              invoiceId: inv.id,
              type: 'late_fee',
              amount: tk(lateFee),
              balanceAfter: tk(owed - paid),
              createdAt: dhakaAt(dayOf(period, fee.dueDay + 1), 1),
            });
          };
          const pay = async (amount: number, day: number) => {
            const method = pick([
              'cash',
              'cash',
              'bkash',
              'nagad',
              'bank',
            ] as const);
            const at = dhakaAt(dayOf(period, day), 10 + Math.floor(rand() * 8));
            const [p] = await tx
              .insert(payments)
              .values({
                invoiceId: inv.id,
                amount: tk(amount),
                method,
                idempotencyKey: `seed-${randomUUID()}`,
                trxId:
                  method === 'cash'
                    ? null
                    : randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase(),
                recordedBy: recorder!,
                createdAt: at,
              })
              .returning({ id: payments.id });
            paid += amount;
            paymentCount++;
            await tx.insert(ledgerEntries).values({
              studentId: s.id,
              invoiceId: inv.id,
              paymentId: p.id,
              type: 'payment',
              amount: tk(-amount),
              balanceAfter: tk(owed - paid),
              createdAt: at,
            });
          };

          if (late) {
            await addLateFee();
            await pay(
              owed,
              fee.dueDay + 1 + Math.floor(rand() * (lastDay - fee.dueDay)),
            );
          } else if (outcome !== 'none' && onTimeDays >= 1) {
            const amount =
              outcome === 'full'
                ? fee.amount
                : Math.round((fee.amount * (0.3 + rand() * 0.4)) / 100) * 100;
            await pay(amount, 1 + Math.floor(rand() * onTimeDays));
          }
          if (pastDue && paid < owed && lateFee === 0 && fee.lateFee > 0)
            await addLateFee();

          const status =
            paid >= owed
              ? 'paid'
              : pastDue
                ? 'overdue'
                : paid > 0
                  ? 'partial'
                  : 'unpaid';
          await tx
            .update(invoices)
            .set({ amountPaid: tk(paid), lateFee: tk(lateFee), status })
            .where(eq(invoices.id, inv.id));
        }
      }
    }
  });
  console.log(
    `[seed] history: ${invoiceCount} invoices and ${paymentCount} payments for ${months.join(', ')}`,
  );
}

// Fake teachers and staff for payroll. Addresses are on example.com (reserved, never
// delivered): add real people from the Payroll page before sending payslips.
const EMPLOYEES: [
  name: string,
  designation: string,
  type: 'fixed' | 'per_class' | 'per_hour',
  rate: string,
][] = [
  ['Kamal Uddin', 'Head teacher (Physics)', 'fixed', '35000.00'],
  ['Farhana Rahman', 'Chemistry teacher', 'per_class', '600.00'],
  ['Jahid Hossain', 'Math teacher', 'per_class', '550.00'],
  ['Shirin Akter', 'English teacher', 'per_hour', '400.00'],
  ['Mahbub Alam', 'Office manager', 'fixed', '22000.00'],
  ['Rokeya Begum', 'Office assistant', 'fixed', '12000.00'],
];

/** Employees, recurring bills and a few expenses, so payroll and reports have data. */
async function seedFinance(db: ReturnType<typeof createDb>['db']) {
  const added = await db
    .insert(employees)
    .values(
      EMPLOYEES.map(([name, designation, salaryType, rate]) => ({
        name,
        designation,
        salaryType,
        rate,
        email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
      })),
    )
    .onConflictDoNothing({ target: employees.email })
    .returning({ id: employees.id });
  console.log(`[seed] employees inserted: ${added.length}`);

  const [admin] = await db
    .select()
    .from(users)
    .where(eq(users.role, 'admin'))
    .limit(1);
  const [staff] = await db
    .select()
    .from(users)
    .where(eq(users.role, 'staff'))
    .limit(1);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(recurringBills);
  if (n > 0) {
    console.log('[seed] recurring bills: already there, expenses skipped');
    return;
  }
  await db.insert(recurringBills).values([
    {
      category: 'rent',
      vendor: 'Mirpur Properties',
      amount: '45000.00',
      dueDay: 5,
      createdBy: admin.id,
    },
    {
      category: 'internet',
      vendor: 'Link3',
      amount: '2500.00',
      dueDay: 10,
      createdBy: admin.id,
    },
    {
      category: 'electricity',
      vendor: 'DESCO',
      amount: '6500.00',
      dueDay: 15,
      createdBy: admin.id,
    },
  ]);
  const month = dhakaMonthStart();
  const day = (d: number) =>
    `${month.slice(0, 8)}${String(d).padStart(2, '0')}`;
  const now = new Date();
  await db.insert(expenses).values([
    {
      category: 'supplies',
      vendor: 'Nilkhet Stationery',
      amount: '3200.00',
      dueDate: day(3),
      status: 'paid',
      note: 'Markers and exam paper',
      submittedBy: staff.id,
      approvedBy: admin.id,
      approvedAt: now,
      paidAt: now,
      paidBy: admin.id,
      paidMethod: 'cash',
    },
    {
      category: 'maintenance',
      vendor: 'Rahim AC Service',
      amount: '4500.00',
      dueDate: day(12),
      status: 'approved',
      note: 'Classroom 2 AC repair',
      submittedBy: staff.id,
      approvedBy: admin.id,
      approvedAt: now,
    },
    {
      category: 'marketing',
      vendor: 'Prothom Print',
      amount: '1800.00',
      dueDate: day(20),
      status: 'pending',
      note: 'Admission leaflets',
      submittedBy: staff.id,
    },
    {
      category: 'transport',
      vendor: 'Pathao',
      amount: '650.00',
      dueDate: day(8),
      status: 'pending',
      note: 'Exam papers to the board',
      submittedBy: staff.id,
    },
  ]);
  console.log('[seed] 3 recurring bills and 4 expenses added');
}

main().catch((err) => {
  console.error('[seed] failed:', err);
  process.exit(1);
});
