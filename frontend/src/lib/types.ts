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
  id: string; invoiceId: string; period: string; feeType: FeeType; type: "invoice" | "payment" | "late_fee" | "refund" | "void";
  amount: string; balanceAfter: string; createdAt: string;
}
export interface StudentPayment {
  id: string; invoiceId: string; period: string; feeType: FeeType; amount: string; extraAmount: string;
  method: "cash" | "bkash" | "nagad" | "bank"; trxId: string | null; recordedBy: string; createdAt: string;
  voidedAt: string | null; voidReason: string | null; refunded: string;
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
  entity: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null;
}
/** Audit log filter: the entity column's values and how they read. */
export const AUDIT_ENTITIES: Record<string, string> = {
  payment: "Payments and refunds",
  expense: "Expenses",
  employee: "Employees and salaries",
  payroll_entry: "Payroll sheet",
  payroll_run: "Payroll runs",
};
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

// ---------- Background jobs (one pattern for every long task) ----------
export type JobStatus = "queued" | "running" | "done" | "failed";
export interface Job {
  id: string; type: string; title: string; status: JobStatus; progress: number;
  total: number; processed: number; failed: number; unit: string;
  params: Record<string, unknown>; result: Record<string, unknown> | null;
  resultFile: string | null; resultName: string | null; link: string | null;
  error: string | null; createdBy: string | null;
  startedAt: string | null; finishedAt: string | null; createdAt: string;
}
export interface JobItem {
  id: string; jobId: string; ref: string; label: string;
  status: "pending" | "done" | "failed"; attempts: number; error: string | null; updatedAt: string;
}
export interface JobDetail extends Job { items: JobItem[]; canRetry: boolean }
export interface CursorPage<T> { items: T[]; nextCursor: string | null }
export interface AppNotification {
  id: string; userId: string | null; kind: string; title: string; body: string | null;
  link: string | null; readAt: string | null; createdAt: string;
}
export interface QueueJob {
  id: string; name: string; state: string; attemptsMade: number; attempts: number;
  addedAt: number; runAt: number; processedOn: number | null; finishedOn: number | null;
  failedReason: string | null; label: string;
}
export interface QueueState {
  name: string; paused: boolean;
  counts: { waiting: number; active: number; delayed: number; prioritized: number; completed: number; failed: number };
  jobs: QueueJob[];
}

// ---------- Expenses ----------
export type ExpenseStatus = "pending" | "approved" | "rejected" | "paid";
export type ExpenseCategory =
  | "rent" | "electricity" | "water" | "gas" | "internet" | "phone"
  | "supplies" | "maintenance" | "marketing" | "transport" | "other";
export const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: "rent", label: "Rent" },
  { value: "electricity", label: "Electricity" },
  { value: "water", label: "Water" },
  { value: "gas", label: "Gas" },
  { value: "internet", label: "Internet" },
  { value: "phone", label: "Phone" },
  { value: "supplies", label: "Supplies" },
  { value: "maintenance", label: "Maintenance" },
  { value: "marketing", label: "Marketing" },
  { value: "transport", label: "Transport" },
  { value: "other", label: "Other" },
];
export const categoryLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.value === c)?.label ?? c;
export interface ExpenseRow {
  id: string; category: ExpenseCategory; vendor: string; amount: string; dueDate: string;
  status: ExpenseStatus; note: string | null; recurring: boolean; submittedBy: string;
  approvedBy: string | null; approvedAt: string | null; paidAt: string | null;
  deletedAt: string | null; createdAt: string; files: number;
}
export interface ExpenseFile { id: string; name: string; mime: string; size: number; createdAt: string }
export interface ExpenseDetail {
  id: string; category: ExpenseCategory; vendor: string; amount: string; dueDate: string;
  status: ExpenseStatus; note: string | null; submittedBy: string | null; submittedByName: string;
  approvedByName: string | null; approvedAt: string | null; rejectReason: string | null;
  paidAt: string | null; paidMethod: string | null; recurringBillId: string | null;
  deletedAt: string | null; createdAt: string; updatedAt: string; files: ExpenseFile[];
}
export interface ExpenseSummary {
  pending: { count: number; total: string }; approved: { count: number; total: string };
  rejected: { count: number; total: string }; paid: { count: number; total: string };
  dueSoon: { count: number; total: string };
}
export interface RecurringBill {
  id: string; category: ExpenseCategory; vendor: string; amount: string; dueDay: number;
  note: string | null; active: boolean; createdAt: string;
}

// ---------- Fee reminders ----------
export type ReminderKind = "before_3" | "due_day" | "after_7" | "manual";
export type ReminderStatus = "queued" | "sent" | "failed" | "skipped";
export const REMINDER_KINDS: { value: ReminderKind; label: string }[] = [
  { value: "before_3", label: "3 days before" },
  { value: "due_day", label: "Due date" },
  { value: "after_7", label: "7 days overdue" },
  { value: "manual", label: "Sent by staff" },
];
export interface FeeReminder {
  id: string; kind: ReminderKind; status: ReminderStatus; to: string; amount: string;
  dueDate: string | null; message: string; attempts: number; error: string | null;
  sentAt: string | null; createdAt: string; studentId: string; studentCode: string;
  studentName: string; batch: string;
}
export interface ReminderStats {
  today: string;
  byStatus: Partial<Record<ReminderStatus, { today: number; month: number }>>;
  quota: { used: number; limit: number };
  latestRun: Job | null;
}

// ---------- Payroll (D-038) ----------
export type SalaryType = "fixed" | "per_class" | "per_hour";
export const SALARY_TYPES: Record<SalaryType, string> = { fixed: "Fixed monthly", per_class: "Per class", per_hour: "Per hour" };
export interface Employee {
  id: string; name: string; email: string; phone: string | null; designation: string;
  salaryType: SalaryType; rate: string; userId: string | null; active: boolean; createdAt: string;
}
export type PayrollStatus = "draft" | "calculating" | "review" | "sending" | "completed";
export interface PayrollRun {
  id: string; period: string; status: PayrollStatus; totalGross: string; totalNet: string;
  calcJobId: string | null; emailJobId: string | null; sendAt: string | null;
  calculatedAt: string | null; completedAt: string | null; createdAt: string;
}
export interface PayrollEntry {
  id: string; classes: number; hours: string; bonus: string; advance: string; deduction: string; note: string | null;
}
export interface Payslip {
  id: string; units: string; base: string; bonus: string; advance: string; deduction: string; gross: string; net: string;
  status: "calculated" | "generated" | "emailed" | "failed"; error: string | null; emailedAt: string | null; hasPdf: boolean;
}
export interface PayrollSheet {
  run: PayrollRun;
  rows: { employee: Pick<Employee, "id" | "name" | "designation" | "email" | "salaryType" | "rate" | "active">; entry: PayrollEntry; payslip: Payslip | null }[];
}

// ---------- Finance reports (D-036) ----------
export interface FinanceMonth { month: string; income: string; expenses: string; salaries: string; profit: string }
export interface BatchRevenue { batch: string; students: number; billed: string; collected: string; outstanding: string; rate: number | null }
export interface Defaulter {
  id: string; studentCode: string; name: string; batch: string; guardianPhone: string;
  overdueInvoices: number; owed: string; oldestDue: string; daysOverdue: number;
}
export interface FinanceSummary {
  month: string; computedAt: string; cached: boolean; current: FinanceMonth; trend: FinanceMonth[];
  batches: BatchRevenue[]; expenseByCategory: { category: string; total: string }[];
  defaulters: { count: number; owed: string; top: Defaulter[] };
}
