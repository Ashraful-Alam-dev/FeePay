import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionBoundary } from "@/components/section-boundary";
import { Skeleton } from "@/components/ui/skeleton";
import { renewUrl, requireToken } from "@/lib/api";
import { getStudentDetail } from "@/lib/data";
import { bdt } from "@/lib/format";
import { redirect } from "next/navigation";
import { currentRole } from "@/lib/session";
import { InvoicesTable, LedgerTable } from "./tables";
import { PaymentForm } from "./payment-form";
import { StatusToggle } from "./status-toggle";
import { AddInvoiceDialog } from "./add-invoice-dialog";
import { PaymentsCard } from "./payments-card";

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
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold">{student.name}</h1>
        <span className="text-muted-foreground">{student.studentCode} · batch {student.batch}</span>
        <Badge variant={student.status === "active" ? "secondary" : "outline"}>{student.status}</Badge>
        {role === "admin" && <StatusToggle studentId={student.id} name={student.name} status={student.status} />}
      </div>
      {student.status === "inactive" && (
        <p className="text-sm text-muted-foreground">Inactive: no new monthly invoices. Open invoices can still be paid.</p>
      )}
      <p className="text-sm text-muted-foreground">
        {student.feePlan} ({bdt(student.feeAmount)} / month) · guardian {student.guardianPhone}
      </p>

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {[
          ["Still owed", bdt(owed), "text-amber-700"],
          ["Paid so far", bdt(paid), "text-emerald-700"],
          ["Open invoices", String(payable.length), ""],
        ].map(([label, value, tone]) => (
          <Card key={label} className="py-4">
            <CardContent className="px-3 sm:px-4">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className={`text-sm font-semibold tabular-nums sm:text-xl ${tone}`}>{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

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
            <CardContent><PaymentsCard studentId={student.id} payments={payments} admin={role === "admin"} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Ledger</CardTitle></CardHeader>
            <CardContent><LedgerTable data={ledger} /></CardContent>
          </Card>
        </div>
        {/* Staff come here to collect: on phones the payment form goes first. */}
        <div className={`flex min-w-0 flex-col gap-6 ${role === "staff" ? "order-first lg:order-none" : ""}`}>
          <Card>
            <CardHeader><CardTitle className="text-base">Record a payment</CardTitle></CardHeader>
            <CardContent>
              {role === "staff" ? (
                <PaymentForm studentId={student.id} invoices={payable} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Payments are recorded by the batch {student.batch} staff. You can follow them in the ledger and the audit log.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
