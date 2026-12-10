"use client";

import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig,
} from "@/components/ui/chart";
import { bdt, monthLabel } from "@/lib/format";
import { feeTypeLabel, type Charts } from "@/lib/types";

const trendConfig = {
  invoiced: { label: "Invoiced", color: "#8b5cf6" },
  collected: { label: "Collected", color: "#10b981" },
} satisfies ChartConfig;

const STATUS = {
  paid: { label: "Paid", color: "#10b981" },
  partial: { label: "Partial", color: "#0ea5e9" },
  unpaid: { label: "Unpaid", color: "#a3a3a3" },
  overdue: { label: "Overdue", color: "#f43f5e" },
} satisfies ChartConfig;

const feeConfig = { outstanding: { label: "Outstanding", color: "#f59e0b" } } satisfies ChartConfig;

const short = (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v));

export function DashboardCharts({ data }: { data: Charts }) {
  const months = data.months.map((m) => ({
    month: monthLabel(m.month).replace(/ \d{4}$/, (y) => ` '${y.trim().slice(2)}`),
    invoiced: Number(m.invoiced),
    collected: Number(m.collected),
  }));
  const statuses = data.statuses.map((s) => ({ ...s, fill: STATUS[s.status].color }));
  const totalInvoices = statuses.reduce((a, s) => a + s.count, 0);
  const fees = data.feeTypes.map((f) => ({ type: feeTypeLabel(f.feeType), outstanding: Number(f.outstanding), count: f.count }));

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Invoiced vs collected</CardTitle>
          <CardDescription>Last 6 months, BDT</CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={trendConfig} className="h-72 w-full">
            <BarChart data={months} margin={{ left: 4, right: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="month" tickLine={false} axisLine={false} />
              <YAxis tickLine={false} axisLine={false} width={40} tickFormatter={short} />
              <ChartTooltip content={<ChartTooltipContent formatter={(v, n) => <span>{trendConfig[n as keyof typeof trendConfig]?.label}: {bdt(String(v))}</span>} />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar isAnimationActive={false} dataKey="invoiced" fill="var(--color-invoiced)" radius={4} />
              <Bar isAnimationActive={false} dataKey="collected" fill="var(--color-collected)" radius={4} />
            </BarChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invoice status</CardTitle>
          <CardDescription>{totalInvoices} invoices in total</CardDescription>
        </CardHeader>
        <CardContent>
          {totalInvoices === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">No invoices yet.</p>
          ) : (
            <ChartContainer config={STATUS} className="mx-auto aspect-square h-64">
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent nameKey="status" hideLabel />} />
                <Pie isAnimationActive={false} data={statuses} dataKey="count" nameKey="status" innerRadius={55} strokeWidth={4}>
                  {statuses.map((s) => <Cell key={s.status} fill={s.fill} />)}
                </Pie>
                <ChartLegend content={<ChartLegendContent nameKey="status" />} />
              </PieChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle>Outstanding by fee type</CardTitle>
          <CardDescription>What students still owe, per kind of fee</CardDescription>
        </CardHeader>
        <CardContent>
          {fees.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Nothing outstanding.</p>
          ) : (
            <ChartContainer config={feeConfig} className="w-full" style={{ height: Math.max(120, fees.length * 48) }}>
              <BarChart data={fees} layout="vertical" margin={{ left: 8, right: 24 }}>
                <CartesianGrid horizontal={false} />
                <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={short} />
                <YAxis type="category" dataKey="type" tickLine={false} axisLine={false} width={80} />
                <ChartTooltip content={<ChartTooltipContent formatter={(v, _n, item) => <span>{bdt(String(v))} · {item.payload.count} invoice(s)</span>} />} />
                <Bar isAnimationActive={false} dataKey="outstanding" fill="var(--color-outstanding)" radius={4} />
              </BarChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
