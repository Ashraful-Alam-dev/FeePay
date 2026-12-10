import { Suspense } from "react";
import { SectionBoundary } from "@/components/section-boundary";
import { Skeleton } from "@/components/ui/skeleton";
import { StatsCards } from "@/components/stats-cards";
import { requireToken, unwrap } from "@/lib/api";
import { getCharts } from "@/lib/data";
import { DashboardCharts } from "./charts";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">Fees invoiced, collected and still owed.</p>
      </div>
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
    </div>
  );
}

async function ChartsSection() {
  const token = await requireToken("/dashboard");
  return <DashboardCharts data={unwrap(await getCharts(token), "/dashboard")} />;
}
