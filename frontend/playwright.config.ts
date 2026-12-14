import { defineConfig } from "@playwright/test";

// Browser smoke test against the running dev stack (API, worker, web on :3001).
// Logins are the seeded dev users; passwords come from backend/.env, never from code.
try {
  process.loadEnvFile("../backend/.env");
} catch {
  // CI may set SEED_ADMIN_PASSWORD / SEED_STAFF_PASSWORD directly.
}

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001",
    channel: "chrome", // the installed Chrome: no browser download needed
    trace: "retain-on-failure",
  },
});
