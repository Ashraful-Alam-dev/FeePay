import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionBoundary } from "@/components/section-boundary";
import { Skeleton } from "@/components/ui/skeleton";
import { renewUrl, requireToken } from "@/lib/api";
import { getStudentDetail } from "@/lib/data";
import { bdt, planLabel } from "@/lib/format";
import { redirect } from "next/navigation";
import { currentRole } from "@/lib/session";
import { InvoicesTable, LedgerTable } from "./tables";
import { PaymentForm } from "./payment-form";
import { StatusToggle } from "./status-toggle";
import { AddInvoiceDialog } from "./add-invoice-dialog";
import { PaymentsCard } from "./payments-card";

/** 01711118785 → 01711-118785 */
const phone = (p: string) => (/^\d{11}$/.test(p) ? `${p.slice(0, 5)}-${p.slice(5)}` : p);

export default function StudentPage({ params }: PageProps<"/students/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/students" className="text-sm text-muted-foreground hover:text-foreground">← Students</Link>
      <SectionBoundary title="Student details">
        <Suspense fallback={<Skeleton className="h-[32rem] w-full" />}>
          <StudentDetail params={params} />
        </Suspense>
      </SectionBoundary>
    </div>
  );
}

async function StudentDetail({ params }: { params: PageProps<"/students/[id]">["params"] }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const here = `/students/${id}`;
  const token = await requireToken(here);

  // Cached with tag student:<id>; the payment action refreshes it.
  const [result, role] = await Promise.all([getStudentDetail(token, id), currentRole()]);
  if (!result.ok) {
    if (result.status === 401) redirect(renewUrl(here));
    if (result.status === 404) notFound(); // also another batch's student: we don't say it exists
    throw new Error(result.message);
  }
  const { student, invoices, ledger, payments } = result.data;
  const payable = invoices.filter((i) => i.status !== "paid");
  // Display-only totals in paisa (integers), never floats.
  const paisa = (v: string) => { const [a, b = ""] = v.split("."); return BigInt(a) * BigInt(100) + BigInt((b + "00").slice(0, 2)); };
  const fmt = (p: bigint) => `${p / BigInt(100)}.${(p % BigInt(100)).toString().padStart(2, "0")}`;
  const owed = fmt(payable.reduce((t, i) => t + paisa(i.amountDue) + paisa(i.lateFee) - paisa(i.amountPaid), BigInt(0)));
  const paid = fmt(invoices.reduce((t, i) => t + paisa(i.amountPaid), BigInt(0)));

  return (
    <>
      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold">{student.name}</h1>
              <Badge variant="outline" className="capitalize">{student.status}</Badge>
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">Student ID {student.studentCode}</p>
          </div>
          {role === "staff" && <StatusToggle studentId={student.id} name={student.name} status={student.status} />}
        </div>
        <div className="grid gap-x-8 gap-y-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Batch", student.batch],
            ["Fee plan", planLabel(student.feePlan)],
            ["Tuition fee", bdt(student.feeAmount)],
            ["Guardian contact", phone(student.guardianPhone)],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 truncate text-sm font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 divide-x border-t bg-muted/30">
          {[
            ["Outstanding balance", bdt(owed)],
            ["Total paid", bdt(paid)],
            ["Open invoices", String(payable.length)],
          ].map(([label, value]) => (
            <div key={label} className="px-5 py-3">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums sm:text-lg">{value}</p>
            </div>
          ))}
        </div>
        {student.status === "inactive" && (
          <p className="border-t px-5 py-2.5 text-xs text-muted-foreground">
            This account is inactive. Monthly invoices are no longer issued; outstanding invoices can still be settled.
          </p>
        )}
      </Card>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Invoices</CardTitle>
              {role === "staff" && <AddInvoiceDialog studentId={student.id} tuitionAmount={student.feeAmount} />}
            </CardHeader>
            <CardContent><InvoicesTable data={invoices} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Payments</CardTitle></CardHeader>
            <CardContent><PaymentsCard studentId={student.id} payments={payments} canCorrect={role === "staff"} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Ledger</CardTitle></CardHeader>
            <CardContent><LedgerTable data={ledger} /></CardContent>
          </Card>
        </div>
        {/* Staff come here to collect: on phones the payment form goes first. */}
        <div className={`flex min-w-0 flex-col gap-6 ${role === "staff" ? "order-first lg:order-none" : ""}`}>
          <Card>
            <CardHeader><CardTitle className="text-base">Record payment</CardTitle></CardHeader>
            <CardContent>
              {role === "staff" ? (
                <PaymentForm studentId={student.id} invoices={payable} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Fee collection for this student is handled by Batch {student.batch} staff. Every payment is recorded in the ledger and the audit log.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
