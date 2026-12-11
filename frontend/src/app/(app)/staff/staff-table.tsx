"use client";

import { SortableTable, type ST_ColumnDef } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { bdt, personName } from "@/lib/format";
import { rating } from "@/lib/rating";
import type { StaffPerformance } from "@/lib/types";

// Module scope = stable columns.
const columns: ST_ColumnDef<StaffPerformance>[] = [
  {
    accessorKey: "email",
    header: "Staff",
    Cell: ({ row }) => (
      <span className="flex flex-col">
        <span className="font-medium">{personName(row.original.email)}</span>
        <span className="text-xs text-muted-foreground">{row.original.email}</span>
      </span>
    ),
  },
  { accessorKey: "batch", header: "Batch" },
  { accessorKey: "activeStudents", header: "Active students" },
  {
    accessorKey: "collectionRate",
    header: "Collection rate",
    // Columns default to 180px; this cell holds a %, a badge, a bar and an amount line.
    size: 280,
    minSize: 260,
    Cell: ({ row }) => {
      const { collectionRate: rate, paidThisMonth, billedThisMonth } = row.original;
      const r = rating(rate);
      return (
        <span className="flex w-full flex-col gap-1">
          <span className="flex items-center justify-between gap-2">
            <span className="font-semibold tabular-nums">{rate === null ? "–" : `${rate}%`}</span>
            <Badge variant={r.variant} className="shrink-0 whitespace-nowrap">{r.label}</Badge>
          </span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <span className={`block h-full ${r.bar}`} style={{ width: `${Math.min(100, rate ?? 0)}%` }} />
          </span>
          <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{bdt(paidThisMonth)} of {bdt(billedThisMonth)}</span>
        </span>
      );
    },
  },
  { accessorKey: "paymentsThisMonth", header: "Payments recorded" },
  { accessorKey: "collectedThisMonth", header: "Collected this month", sortFn: "alphanumeric", Cell: ({ row }) => bdt(row.original.collectedThisMonth) },
  { accessorKey: "collectedAllTime", header: "Collected all time", sortFn: "alphanumeric", Cell: ({ row }) => bdt(row.original.collectedAllTime) },
  { accessorKey: "outstanding", header: "Still owed (batch)", sortFn: "alphanumeric", Cell: ({ row }) => bdt(row.original.outstanding) },
  {
    accessorKey: "overdueInvoices",
    header: "Overdue",
    Cell: ({ row }) => <span className={row.original.overdueInvoices ? "font-medium text-rose-600" : ""}>{row.original.overdueInvoices}</span>,
  },
];

/** Table on wider screens; one card per staff member on phones. */
export function StaffTable({ data }: { data: StaffPerformance[] }) {
  return (
    <>
      <div className="hidden sm:block">
        <SortableTable columns={columns} data={data} empty="No staff users yet." />
      </div>
      <ul className="flex flex-col gap-3 sm:hidden">
        {data.map((s) => {
          const r = rating(s.collectionRate);
          return (
            <li key={s.id} className="rounded-xl border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{personName(s.email)} <span className="text-sm font-normal text-muted-foreground">· batch {s.batch}</span></p>
                  <p className="truncate text-xs text-muted-foreground">{s.activeStudents} active students · {s.paymentsThisMonth} payments recorded</p>
                </div>
                <Badge variant={r.variant}>{r.label}</Badge>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-xl font-semibold tabular-nums">{s.collectionRate === null ? "–" : `${s.collectionRate}%`}</span>
                <span className="text-xs text-muted-foreground">{bdt(s.paidThisMonth)} of {bdt(s.billedThisMonth)}</span>
              </div>
              <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <span className={`block h-full ${r.bar}`} style={{ width: `${Math.min(100, s.collectionRate ?? 0)}%` }} />
              </span>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div><dt className="text-muted-foreground">Collected</dt><dd className="font-medium tabular-nums">{bdt(s.collectedThisMonth)}</dd></div>
                <div><dt className="text-muted-foreground">Still owed</dt><dd className="font-medium tabular-nums">{bdt(s.outstanding)}</dd></div>
                <div><dt className="text-muted-foreground">Overdue</dt><dd className={`font-medium ${s.overdueInvoices ? "text-rose-600" : ""}`}>{s.overdueInvoices}</dd></div>
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
