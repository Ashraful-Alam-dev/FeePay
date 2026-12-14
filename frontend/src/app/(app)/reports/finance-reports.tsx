"use client";

import { Download, FileSpreadsheet, FileText, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { JobProgressCard } from "@/components/jobs/job-progress-card";
import { useActiveJob, useJobs } from "@/components/jobs/jobs-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { send } from "@/hooks/use-cursor-list";
import { bdt, dateTime, monthLabel } from "@/lib/format";
import type { FinanceSummary, Job } from "@/lib/types";

const chartConfig = {
  income: { label: "Income", color: "#10b981" },
  costs: { label: "Bills + salaries", color: "#f43f5e" },
} satisfies ChartConfig;

const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit" }).format(new Date());
const short = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(v));

const KINDS = {
  "income-expense": "Income vs expense (profit / loss)",
  "batch-revenue": "Batch-wise revenue",
  defaulters: "Defaulters list",
} as const;

/**
 * Finance reports (D-036): a summary for a month (cached 5 minutes in Redis, cleared
 * when money changes), and full CSV/PDF reports built in the background with a
 * progress card and a download link when ready.
 */
export function FinanceReports() {
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    send<FinanceSummary>(`/api/reports/finance/summary?month=${month}`).then(setData, (e) => setError((e as Error).message));
  }, [month]);
  useEffect(load, [load]);

  const c = data?.current;
  const profit = c ? Number(c.profit) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Income and expenses</h2>
          <p className="text-sm text-muted-foreground">
            Income is fees received minus refunds. Costs are bills marked paid plus salaries of sent payrolls.
          </p>
        </div>
        <div className="flex items-end gap-2">
          <div className="grid gap-1">
            <Label htmlFor="fin-month" className="text-xs">Month</Label>
            <Input id="fin-month" type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-9 w-40" />
          </div>
          <Button variant="outline" size="icon" onClick={load} aria-label="Refresh">
            <RefreshCw />
          </Button>
        </div>
      </div>

      {error ? (
        <Card className="border-dashed"><CardContent className="py-8 text-center text-sm text-red-700">{error}</CardContent></Card>
      ) : !data || !c ? (
        <div className="grid gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label={`Income, ${monthLabel(`${month}-01`)}`} value={bdt(c.income)} tone="text-emerald-700" />
            <Stat label="Bills paid" value={bdt(c.expenses)} />
            <Stat label="Salaries" value={bdt(c.salaries)} />
            <Stat label={profit >= 0 ? "Profit" : "Loss"} value={bdt(c.profit.replace("-", ""))} tone={profit >= 0 ? "text-emerald-700" : "text-red-700"} />
          </div>
          <p className="-mt-3 text-xs text-muted-foreground">
            Figures from {dateTime(data.computedAt)}{data.cached ? " (cached, refreshes within 5 minutes or when money changes)" : ""}.
          </p>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">Last 6 months</CardTitle>
                <CardDescription>Fee income against expenses and payroll</CardDescription>
              </CardHeader>
              <CardContent>
                <ChartContainer config={chartConfig} className="h-64 w-full">
                  <BarChart data={data.trend.map((m) => ({ month: monthLabel(`${m.month}-01`), income: Number(m.income), costs: Number(m.expenses) + Number(m.salaries) }))}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="month" tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={short} width={40} tickLine={false} axisLine={false} />
                    <ChartTooltip content={<ChartTooltipContent formatter={(v, n) => `${chartConfig[n as keyof typeof chartConfig]?.label ?? n}: ${bdt(Number(v).toFixed(2))}`} />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar dataKey="income" fill="var(--color-income)" radius={4} />
                    <Bar dataKey="costs" fill="var(--color-costs)" radius={4} />
                  </BarChart>
                </ChartContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Bills by category</CardTitle>
                <CardDescription>Paid in {monthLabel(`${month}-01`)}</CardDescription>
              </CardHeader>
              <CardContent>
                {!data.expenseByCategory.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">No expenses were paid this month.</p>
                ) : (
                  <ul className="flex flex-col gap-2 text-sm">
                    {data.expenseByCategory.map((x) => (
                      <li key={x.category} className="flex justify-between gap-2">
                        <span className="capitalize">{x.category}</span>
                        <span className="tabular-nums">{bdt(x.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Revenue by batch</CardTitle>
                <CardDescription>Billed: invoices due in {monthLabel(`${month}-01`)}. Collected: payments received in the same month.</CardDescription>
              </CardHeader>
              <CardContent className="@container/list">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Batch</TableHead>
                      <TableHead className="hidden text-right @md/list:table-cell">Billed</TableHead>
                      <TableHead className="text-right">Collected</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.batches.map((b) => (
                      <TableRow key={b.batch}>
                        <TableCell>{b.batch} <span className="text-xs text-muted-foreground">· {b.students} students</span></TableCell>
                        <TableCell className="hidden text-right tabular-nums @md/list:table-cell">{bdt(b.billed)}</TableCell>
                        <TableCell className="text-right tabular-nums">{bdt(b.collected)}</TableCell>
                        <TableCell className="text-right tabular-nums">{b.rate === null ? "—" : `${b.rate}%`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Overdue accounts</CardTitle>
                <CardDescription>
                  {data.defaulters.count} students owe {bdt(data.defaulters.owed)} overdue
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!data.defaulters.top.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Nobody is overdue.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {data.defaulters.top.map((d) => (
                      <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                        <Link href={`/students/${d.id}`} className="min-w-0 hover:underline">
                          <span className="font-medium">{d.name}</span>{" "}
                          <span className="text-xs text-muted-foreground">{d.studentCode} · {d.batch}</span>
                        </Link>
                        <span className="flex shrink-0 items-center gap-2">
                          <Badge variant="outline" className="border-red-200 text-red-700">{d.daysOverdue} days</Badge>
                          <span className="tabular-nums">{bdt(d.owed)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <GenerateReport defaultTo={month} />
    </div>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <Card size="sm">
      <CardContent>
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
      </CardContent>
    </Card>
  );
}

function GenerateReport({ defaultTo }: { defaultTo: string }) {
  const [kind, setKind] = useState<keyof typeof KINDS>("income-expense");
  const [format, setFormat] = useState<"csv" | "pdf">("pdf");
  const [from, setFrom] = useState(() => {
    const [y, m] = defaultTo.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 6, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  const [to, setTo] = useState(defaultTo);
  const [jobIds, setJobIds] = useState<string[]>([]);
  const { track } = useJobs();
  const key = `${kind}:${format}:${from}:${to}`;
  const running = useActiveJob("report.generate", key);

  async function generate() {
    try {
      const job = await send<Job>("/api/reports/finance/generate", { method: "POST", json: { kind, format, from, to } });
      track(job);
      setJobIds((ids) => [job.id, ...ids.filter((i) => i !== job.id)].slice(0, 5));
      toast.info("Preparing your report", { description: "You may leave this page. A notification will appear when the report is ready." });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Export full report</CardTitle>
        <CardDescription>Generated in the background as CSV (Excel-compatible) or PDF. Available for 7 days.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1">
            <Label htmlFor="r-kind" className="text-xs">Report</Label>
            <NativeSelect id="r-kind" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof KINDS)}>
              {Object.entries(KINDS).map(([v, l]) => <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          {kind !== "defaulters" && (
            <>
              <div className="grid gap-1">
                <Label htmlFor="r-from" className="text-xs">From</Label>
                <Input id="r-from" type="month" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="h-9 w-40" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="r-to" className="text-xs">To</Label>
                <Input id="r-to" type="month" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className="h-9 w-40" />
              </div>
            </>
          )}
          <div className="flex gap-1" role="radiogroup" aria-label="Format">
            <Button variant={format === "pdf" ? "default" : "outline"} size="sm" onClick={() => setFormat("pdf")} aria-pressed={format === "pdf"}>
              <FileText /> PDF
            </Button>
            <Button variant={format === "csv" ? "default" : "outline"} size="sm" onClick={() => setFormat("csv")} aria-pressed={format === "csv"}>
              <FileSpreadsheet /> CSV
            </Button>
          </div>
          <Button onClick={generate} disabled={!!running || (kind !== "defaulters" && from > to)}>
            <Download /> {running ? "Building…" : "Generate"}
          </Button>
        </div>
        {jobIds.map((id) => <JobProgressCard key={id} jobId={id} viewLabel="Download" />)}
      </CardContent>
    </Card>
  );
}
