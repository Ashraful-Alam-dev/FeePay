import { expect, test, type Page } from "@playwright/test";

const ADMIN = { email: "admin@feepay.com", password: process.env.SEED_ADMIN_PASSWORD ?? "" };
const STAFF = { email: "staff.a@feepay.com", password: process.env.SEED_STAFF_PASSWORD ?? "" };

async function signIn(page: Page, who: { email: string; password: string }) {
  test.skip(!who.password, "Set SEED_ADMIN_PASSWORD / SEED_STAFF_PASSWORD (backend/.env)");
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email" }).fill(who.email);
  await page.getByRole("textbox", { name: "Password" }).fill(who.password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("admin: dashboard quick actions, payroll, reports, jobs, audit", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/dashboard");
  await expect(page.getByText("Run payroll")).toBeVisible();
  await expect(page.getByText("Approve expenses")).toBeVisible();

  await page.getByText("Run payroll").click();
  await expect(page).toHaveURL(/\/payroll\/\d{4}-\d{2}$/);
  await expect(page.getByRole("heading", { name: "Payroll" })).toBeVisible();
  await page.getByRole("tab", { name: /Employees/ }).click();
  await expect(page.getByRole("button", { name: /Add employee/ })).toBeVisible();

  await page.goto("/reports");
  await expect(page.getByText("Income and expenses")).toBeVisible();
  await expect(page.getByText("Revenue by batch")).toBeVisible();

  await page.goto("/jobs");
  await page.getByRole("tab", { name: "Queues" }).click();
  await expect(page.getByText("email", { exact: true })).toBeVisible();

  await page.goto("/audit");
  await expect(page.getByLabel("Kind of record")).toBeVisible();
});

test("staff: expenses and reminders, no payroll in the menu", async ({ page }) => {
  await signIn(page, STAFF);
  await page.goto("/expenses");
  await expect(page.getByRole("button", { name: /New expense|Add expense/i })).toBeVisible();
  await page.goto("/reminders");
  await expect(page.getByText(/reminder/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Payroll" })).toHaveCount(0);
});
