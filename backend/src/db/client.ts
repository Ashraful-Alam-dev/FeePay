import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

/** One connection pool + Drizzle instance. Used by the app, the seed script and tests. */
export function createDb(connectionString: string): { db: Db; pool: Pool } {
  const pool = new Pool({
    connectionString,
    // Neon offers SCRAM-SHA-256-PLUS; binding the login to the TLS channel
    // stops a man-in-the-middle from replaying it.
    enableChannelBinding: true,
    max: 10,
  });
  const db = drizzle(pool, { schema });
  return { db, pool };
}
