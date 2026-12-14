import { AlertTriangle, Banknote, ChevronRight, HandCoins, Receipt, Users } from "lucide-react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { requireToken, unwrap } from "@/lib/api";
import { getDashboard } from "@/lib/data";
import { bdt, dateTime } from "@/lib/format";

/** KPI tiles. Cached ('use cache' + tag "dashboard"); payments and new invoices refresh it. */
export async function StatsCards({ here }: { here: string }) {
  const token = await requireToken(here);
  const d = unwrap(await getDashboard(token), here);
  const stats = [
    { label: "Active students", value: String(d.activeStudents), icon: Users, tone: "text-sky-600 bg-sky-50", href: "/students", action: "View students" },
    { label: "Invoiced this month", value: bdt(d.invoicedThisMonth), icon: Receipt, tone: "text-violet-600 bg-violet-50", href: "/reports", action: "Batch revenue" },
    { label: "Collected this month", value: bdt(d.collectedThisMonth), icon: HandCoins, tone: "text-emerald-600 bg-emerald-50", href: "/reports", action: "Profit and loss" },
    { label: "Outstanding", value: bdt(d.outstanding), icon: Banknote, tone: "text-amber-600 bg-amber-50", href: "/staff", action: "Collection by staff" },
    { label: "Overdue invoices", value: String(d.overdueInvoices), icon: AlertTriangle, tone: "text-rose-600 bg-rose-50", href: "/reports", action: "Defaulters list" },
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {/* Each tile is a quick action: it opens the page where you act on that number. */}
        {stats.map(({ label, value, icon: Icon, tone, href, action }) => (
          <Link key={label} href={href} className="group rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label={`${label}: ${value}. ${action}`}>
            <Card className="h-full py-4 transition-colors group-hover:border-primary/40 group-hover:bg-muted/40">
              <CardContent className="flex items-center gap-3 px-4">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-muted-foreground">{label}</p>
                  <p className="text-lg font-semibold whitespace-nowrap tabular-nums">{value}</p>
                  <p className="flex items-center text-xs text-primary opacity-70 group-hover:opacity-100">
                    {action} <ChevronRight className="size-3" />
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {d.scope === "all" ? "All batches" : `Batch ${d.scope}`} · computed {dateTime(d.computedAt)}
      </p>
    </div>
  );
}
