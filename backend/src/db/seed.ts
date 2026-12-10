// Seed: 2 fee plans, 1 admin, 1 staff user for batch A.
// Safe to run twice: existing rows are left alone (ON CONFLICT DO NOTHING).
// Run: npm run db:seed
import { hashPassword } from '../auth/password';
import { createDb } from './client';
import { feePlans, users } from './schema';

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
    const plans = await db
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
      .onConflictDoNothing({ target: feePlans.name })
      .returning({ name: feePlans.name });
    console.log(
      `[seed] fee plans inserted: ${plans.length} (existing ones skipped)`,
    );

    const people = await db
      .insert(users)
      .values([
        {
          email: 'admin@feeflow.test',
          passwordHash: await hashPassword(SEED_ADMIN_PASSWORD),
          role: 'admin',
          batch: null,
        },
        {
          email: 'staff.a@feeflow.test',
          passwordHash: await hashPassword(SEED_STAFF_PASSWORD),
          role: 'staff',
          batch: 'A',
        },
      ])
      .onConflictDoNothing({ target: users.email })
      .returning({ email: users.email });
    console.log(
      `[seed] users inserted: ${people.map((u) => u.email).join(', ') || 'none (already there)'}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[seed] failed:', err);
  process.exit(1);
});
