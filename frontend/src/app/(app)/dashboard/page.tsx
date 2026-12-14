import { Suspense } from "react";
import { AdminOnlyNotice } from "@/components/admin-only";
import { SectionBoundary } from "@/components/section-boundary";
import { Skeleton } from "@/components/ui/skeleton";
import { StatsCards } from "@/components/stats-cards";
import { requireToken, unwrap } from "@/lib/api";
import { getCharts } from "@/lib/data";
import { currentRole } from "@/lib/session";
import { DashboardCharts } from "./charts";
import { QuickActions } from "./quick-actions";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Overview</h1>
        <p className="text-sm text-muted-foreground">Institution-wide financial position: fees billed, collected and outstanding across all batches.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AdminDashboard />
      </Suspense>
    </div>
  );
}

// Admin only; the API also answers 403 to staff.
async function AdminDashboard() {
  if ((await currentRole()) !== "admin") return <AdminOnlyNotice what="the dashboard" />;
  return (
    <>
      <QuickActions />
      <SectionBoundary title="Summary">
        <Suspense fallback={<Skeleton className="h-24 w-full" />}>
          <StatsCards here="/dashboard" />
        </Suspense>
      </SectionBoundary>
      <SectionBoundary title="Charts">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ChartsSection />
        </Suspense>
      </SectionBoundary>
    </>
  );
}

async function ChartsSection() {
  const token = await requireToken("/dashboard");
  return <DashboardCharts data={unwrap(await getCharts(token), "/dashboard")} />;
}
