// Shapes returned by the NestJS API. Money is always a string like "1000.00".
export type Role = "admin" | "staff";
export interface User { id: string; email: string; role: Role; batch: string | null }

export interface StudentRow {
  id: string; studentCode: string; name: string; batch: string;
  guardianPhone: string; status: "active" | "inactive"; feePlan: string;
}
export interface StudentPage { items: StudentRow[]; total: number; page: number; pageSize: number }
export interface StudentDetail extends StudentRow { feePlanId: string; feeAmount: string }

export type InvoiceStatus = "unpaid" | "partial" | "paid" | "overdue";
export type FeeType = "tuition" | "admission" | "exam" | "transport" | "other";
export const FEE_TYPES: { value: FeeType; label: string }[] = [
  { value: "tuition", label: "Tuition" },
  { value: "admission", label: "Admission" },
  { value: "exam", label: "Exam" },
  { value: "transport", label: "Transport" },
  { value: "other", label: "Other" },
];
export const feeTypeLabel = (t: FeeType) => FEE_TYPES.find((f) => f.value === t)?.label ?? t;

export interface Invoice {
  id: string; period: string; feeType: FeeType; title: string | null; amountDue: string; lateFee: string;
  amountPaid: string; status: InvoiceStatus; dueDate: string;
}
export interface LedgerEntry {
  id: string; invoiceId: string; period: string; feeType: FeeType; type: "invoice" | "payment" | "late_fee";
  amount: string; balanceAfter: string; createdAt: string;
}
export interface Dashboard {
  scope: string; activeStudents: number; invoicedThisMonth: string; collectedThisMonth: string;
  outstanding: string; overdueInvoices: number; computedAt: string;
}
export interface ImportJob {
  id: string; status: "queued" | "processing" | "done" | "failed"; totalRows: number | null;
  processedRows: number; failedRows: number; errors: { line: number; studentCode: string; error: string }[];
  error: string | null; createdAt: string; finishedAt: string | null;
}
export interface JobRun {
  id: string; name: string; runKey: string; attempt: number; startedAt: string;
  finishedAt: string | null; rowsAffected: number | null; status: "running" | "done" | "failed"; error: string | null;
}
export interface Charts {
  months: { month: string; invoiced: string; collected: string }[];
  statuses: { status: InvoiceStatus; count: number }[];
  feeTypes: { feeType: FeeType; outstanding: string; count: number }[];
}
export interface AuditRow {
  id: string; createdAt: string; actor: string; action: string; outcome: "success" | "failed"; message: string;
}
export interface AuditPage { items: AuditRow[]; total: number; page: number; pageSize: number }
export interface StaffPerformance {
  id: string; email: string; batch: string; activeStudents: number;
  paymentsThisMonth: number; collectedThisMonth: string; collectedAllTime: string;
  billedThisMonth: string; paidThisMonth: string; collectionRate: number | null;
  outstanding: string; overdueInvoices: number;
}
export interface StaffReport { month: string; staff: StaffPerformance[] }
export interface DueStudent {
  id: string; studentCode: string; name: string; guardianPhone: string; owed: string;
  openInvoices: number; overdueInvoices: number; oldestDueDate: string; remindedToday: boolean;
}
export interface MyDay {
  name: string; batch: string; today: string; month: string;
  collectedToday: { count: number; amount: string }; collectedThisMonth: { count: number; amount: string };
  batchRate: number | null; billedThisMonth: string; paidThisMonth: string; outstanding: string;
  rank: number | null; staffCount: number; due: DueStudent[];
}
