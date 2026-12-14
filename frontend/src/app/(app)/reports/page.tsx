import { Suspense } from "react";
import { AdminOnlyNotice } from "@/components/admin-only";
import { Skeleton } from "@/components/ui/skeleton";
import { currentRole } from "@/lib/session";
import { FinanceReports } from "./finance-reports";
import { ReportDownload } from "./report-download";

export default function ReportsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Financial reports</h1>
        <p className="text-sm text-muted-foreground">Profit and loss, revenue by batch, outstanding accounts, and downloadable fee collection statements.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <AdminReports />
      </Suspense>
    </div>
  );
}

// Admin only; the API also answers 403 to staff.
async function AdminReports() {
  if ((await currentRole()) !== "admin") return <AdminOnlyNotice what="reports" />;
  return (
    <>
      <FinanceReports />
      <div>
        <h2 className="mb-3 text-lg font-semibold">Fee collection summary</h2>
        <ReportDownload />
      </div>
    </>
  );
}
