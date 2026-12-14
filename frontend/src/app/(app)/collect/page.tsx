import { CalendarCheck, HandCoins, Trophy, Wallet } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { SectionBoundary } from "@/components/section-boundary";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, requireToken, unwrap } from "@/lib/api";
import { bdt, monthLabel } from "@/lib/format";
import type { MyDay } from "@/lib/types";
import { rating } from "@/lib/rating";
import { DueList } from "./due-list";

export default function CollectPage() {
  return (
    <div className="flex flex-col gap-6">
      <SectionBoundary title="My collections">
        <Suspense fallback={<Skeleton className="h-[32rem] w-full" />}>
          <MyCollections />
        </Suspense>
      </SectionBoundary>
    </div>
  );
}

/** Not cached: it changes with every payment and reminder. */
async function MyCollections() {
  const here = "/collect";
  const token = await requireToken(here);
  const result = await api<MyDay>("/staff/me", token);
  if (!result.ok && result.status === 403) {
    return (
      <Card className="border-dashed">
        <CardContent className="py-10 text-center text-sm">
          This page is for staff. See the <Link className="underline" href="/staff">staff performance</Link> page instead.
        </CardContent>
      </Card>
    );
  }
  const d = unwrap(result, here);
  const r = rating(d.batchRate);
  const overdue = d.due.filter((s) => s.overdueInvoices > 0).length;

  const tiles = [
    { label: "Collected today", value: bdt(d.collectedToday.amount), sub: `${d.collectedToday.count} payment${d.collectedToday.count === 1 ? "" : "s"}`, icon: CalendarCheck, tone: "text-emerald-600 bg-emerald-50" },
    { label: `My collections, ${monthLabel(d.month)}`, value: bdt(d.collectedThisMonth.amount), sub: `${d.collectedThisMonth.count} payments recorded`, icon: HandCoins, tone: "text-sky-600 bg-sky-50" },
    { label: "Still owed in my batch", value: bdt(d.outstanding), sub: `${d.due.length} students · ${overdue} overdue`, icon: Wallet, tone: "text-amber-600 bg-amber-50" },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Collections</h1>
        <p className="text-sm text-muted-foreground">Batch {d.batch} · Outstanding balances and this month&apos;s collection progress for {d.name}.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {tiles.map(({ label, value, sub, icon: Icon, tone }, i) => (
          <Card key={label} className={`py-3 sm:py-4 ${i === 2 ? "col-span-2 sm:col-span-1" : ""}`}>
            <CardContent className="flex items-center gap-3 px-3 sm:px-4">
              <div className={`hidden size-10 shrink-0 items-center justify-center rounded-lg sm:flex ${tone}`}><Icon className="size-5" /></div>
              <div className="min-w-0">
                <p className="truncate text-xs text-muted-foreground">{label}</p>
                <p className="text-base font-semibold whitespace-nowrap tabular-nums sm:text-lg">{value}</p>
                <p className="truncate text-xs text-muted-foreground">{sub}</p>
              </div>
            </CardContent>
          </Card>
        ))}
        <Card className="order-first col-span-2 py-3 sm:order-none sm:col-span-1 sm:py-4">
          <CardContent className="flex flex-col gap-2 px-3 sm:px-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">Batch collection rate</p>
              {d.rank && (
                <span className="flex items-center gap-1 text-xs font-medium text-amber-700">
                  <Trophy className="size-3.5" /> #{d.rank} of {d.staffCount}
                </span>
              )}
            </div>
            <p className="text-lg font-semibold tabular-nums">{d.batchRate === null ? "–" : `${d.batchRate}%`} <span className="text-xs font-normal text-muted-foreground">{r.label}</span></p>
            <span className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <span className={`block h-full ${r.bar}`} style={{ width: `${Math.min(100, d.batchRate ?? 0)}%` }} />
            </span>
            <p className="text-xs text-muted-foreground">{bdt(d.paidThisMonth)} of {bdt(d.billedThisMonth)}</p>
          </CardContent>
        </Card>
      </div>

      <DueList students={d.due} />
    </div>
  );
}
