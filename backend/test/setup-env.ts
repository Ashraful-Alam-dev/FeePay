// Runs before every integration test file and points the app at the test database and
// test queue prefix. process.env wins over backend/.env, so these overrides stick.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Jest gives each test file its own copy of process.env, so copy the values in explicitly.
const fileEnv = parseEnv(readFileSync('.env', 'utf8'));
for (const [key, value] of Object.entries(fileEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

if (!fileEnv.TEST_DATABASE_URL || !fileEnv.TEST_BULLMQ_PREFIX) {
  throw new Error(
    'TEST_DATABASE_URL and TEST_BULLMQ_PREFIX must be set in backend/.env',
  );
}
process.env.DATABASE_URL = fileEnv.TEST_DATABASE_URL;
process.env.BULLMQ_PREFIX = fileEnv.TEST_BULLMQ_PREFIX;
