import { defineConfig } from 'drizzle-kit';

// Node's built-in .env loader (no dotenv package).
process.loadEnvFile('.env');

// `npm run db:migrate:test` targets the test database. npm sets npm_lifecycle_event
// to the script name on every OS, so no cross-env package is needed.
const url =
  process.env.npm_lifecycle_event === 'db:migrate:test'
    ? process.env.TEST_DATABASE_URL
    : process.env.DATABASE_URL;

if (!url) throw new Error('Database URL is missing in backend/.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
