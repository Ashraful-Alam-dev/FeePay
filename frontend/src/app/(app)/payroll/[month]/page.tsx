import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PayrollView } from "../payroll-view";

export default function PayrollMonthPage({ params }: PageProps<"/payroll/[month]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Month params={params} />
    </Suspense>
  );
}

async function Month({ params }: { params: PageProps<"/payroll/[month]">["params"] }) {
  const { month } = await params;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) notFound();
  return <PayrollView month={month} />;
}
