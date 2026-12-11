import { Medal } from "lucide-react";
import { Suspense } from "react";
import { AdminOnlyNotice } from "@/components/admin-only";
import { SectionBoundary } from "@/components/section-boundary";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, requireToken, unwrap } from "@/lib/api";
import { bdt, monthLabel, personName } from "@/lib/format";
import type { StaffReport } from "@/lib/types";
import { StaffTable } from "./staff-table";

export default function StaffPerformancePage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Staff performance</h1>
        <p className="text-sm text-muted-foreground">
          How much of each batch&apos;s bill for this month is paid, and what each staff member recorded.
        </p>
      </div>
      <SectionBoundary title="Staff performance">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <StaffSection />
        </Suspense>
      </SectionBoundary>
    </div>
  );
}

/** Not cached: a handful of staff rows, always fresh. */
async function StaffSection() {
  const here = "/staff";
  const token = await requireToken(here);
  const result = await api<StaffReport>("/staff/performance", token);
  if (!result.ok && result.status === 403) return <AdminOnlyNotice what="staff performance" />;
  const report = unwrap(result, here);
  // Best collection rate first; staff with nothing billed go last.
  const staff = [...report.staff].sort((a, b) => (b.collectionRate ?? -1) - (a.collectionRate ?? -1));
  const best = staff.find((s) => s.collectionRate !== null);

  return (
    <div className="flex flex-col gap-4">
      {best && (
        <Card className="py-4">
          <CardContent className="flex items-center gap-3 px-4">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <Medal className="size-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Top collector in {monthLabel(report.month)}</p>
              <p className="font-semibold">
                {personName(best.email)} · batch {best.batch} · {best.collectionRate}% collected ({bdt(best.paidThisMonth)})
              </p>
            </div>
          </CardContent>
        </Card>
      )}
      <StaffTable data={staff} />
      <p className="text-xs text-muted-foreground">
        Collection rate = paid ÷ billed for {monthLabel(report.month)} invoices in the staff member&apos;s batch.
        Good is 80% or more, average 50–79%. Payments recorded and collected amounts count only payments that staff member entered.
      </p>
    </div>
  );
}
