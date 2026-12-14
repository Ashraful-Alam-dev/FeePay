import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { api } from "./api";
import type { Charts, Dashboard, Invoice, LedgerEntry, StudentDetail, StudentPayment } from "./types";

/*
 * Page cache (D-018). The token is a function argument, so it's part of the cache key:
 * each user (and each 15-minute token) gets its own entries, and one user's batch is
 * never served to another. Tags let the payment action refresh them.
 */

export async function getDashboard(token: string) {
  "use cache";
  cacheTag("dashboard");
  cacheLife("minutes");
  return api<Dashboard>("/dashboard", token);
}

export async function getCharts(token: string) {
  "use cache";
  cacheTag("dashboard");
  cacheLife("minutes");
  return api<Charts>("/dashboard/charts", token);
}

export async function getStudentDetail(token: string, id: string) {
  "use cache";
  cacheTag(`student:${id}`);
  cacheLife("minutes");
  const [student, invoices, ledger, payments] = await Promise.all([
    api<StudentDetail>(`/students/${id}`, token),
    api<Invoice[]>(`/students/${id}/invoices`, token),
    api<LedgerEntry[]>(`/students/${id}/ledger`, token),
    api<StudentPayment[]>(`/students/${id}/payments`, token),
  ]);
  if (!student.ok) return student;
  if (!invoices.ok) return invoices;
  if (!ledger.ok) return ledger;
  if (!payments.ok) return payments;
  return { ok: true as const, data: { student: student.data, invoices: invoices.data, ledger: ledger.data, payments: payments.data } };
}
