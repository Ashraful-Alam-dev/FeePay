"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useTransition } from "react";
import { BASIC, ShadcnTable, useFitColumns, useShadcnTable, type ST_ColumnDef } from "@/components/data-table";
import type { ST_TableOptions } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { planLabel } from "@/lib/format";
import type { StudentPage, StudentRow } from "@/lib/types";

const columns: ST_ColumnDef<StudentRow>[] = [
  {
    accessorKey: "studentCode",
    header: "Code", size: 110, meta: { priority: 0 },
    Cell: ({ row }) => (
      <Link className="font-medium underline-offset-4 hover:underline" href={`/students/${row.original.id}`}>
        {row.original.studentCode}
      </Link>
    ),
  },
  { accessorKey: "name", header: "Name", size: 180, meta: { priority: 0 } },
  { accessorKey: "batch", header: "Batch", size: 80, meta: { priority: 3 } },
  // Same order as the CSV import: student_code,name,batch,guardian_phone,fee_plan
  { accessorKey: "guardianPhone", header: "Guardian phone", size: 140, meta: { priority: 4 } },
  { accessorKey: "feePlan", header: "Fee plan", size: 120, meta: { priority: 5 }, Cell: ({ row }) => planLabel(row.original.feePlan) },
  {
    accessorKey: "status",
    header: "Status", size: 100, meta: { priority: 1 },
    Cell: ({ row }) => (
      <Badge variant={row.original.status === "active" ? "secondary" : "outline"}>{row.original.status}</Badge>
    ),
  },
];

// Server-side paging and search: page and search text live in the URL, the server
// component fetches that one page, and PostgreSQL filters with its indexes.
export function StudentsTable({ page, q, staff }: { page: StudentPage; q: string; staff: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const pagination = useMemo(() => ({ pageIndex: page.page - 1, pageSize: page.pageSize }), [page.page, page.pageSize]);

  const go = (next: { page?: number; pageSize?: number; q?: string }) => {
    const sp = new URLSearchParams(params.toString());
    if (next.page !== undefined) sp.set("page", String(next.page));
    if (next.pageSize !== undefined) sp.set("pageSize", String(next.pageSize));
    if (next.q !== undefined) {
      if (next.q) sp.set("q", next.q);
      else sp.delete("q");
      sp.set("page", "1");
    }
    startTransition(() => router.replace(`${pathname}?${sp.toString()}`, { scroll: false }));
  };

  const { ref: fitRef, columnVisibility } = useFitColumns(columns);

  const table = useShadcnTable<StudentRow>({
    ...BASIC,
    columns,
    data: page.items,
    getRowId: (r: StudentRow) => r.id,
    enableSorting: false,
    manualPagination: true,
    manualFiltering: true,
    rowCount: page.total,
    enableGlobalFilter: true,
    positionGlobalFilter: "left",
    initialState: { showGlobalFilter: true }, // search box visible, not behind an icon
    state: { columnVisibility, pagination, globalFilter: q, isLoading: pending, showProgressBars: pending },
    onPaginationChange: (updater: unknown) => {
      const nextState = typeof updater === "function" ? (updater as (p: typeof pagination) => typeof pagination)(pagination) : (updater as typeof pagination);
      go({ page: nextState.pageIndex + 1, pageSize: nextState.pageSize });
    },
    onGlobalFilterChange: (value: unknown) => {
      const text = typeof value === "string" ? value : "";
      if (text !== q) go({ q: text });
    },
    localization: { noRecordsToDisplay: q ? `No students match "${q}"` : staff ? "No student accounts in your batch yet. Import a CSV file to add them." : "No student accounts have been created yet." },
  } as unknown as ST_TableOptions<StudentRow>);

  return (
    <div ref={fitRef} className="min-w-0">
      <ShadcnTable table={table} />
    </div>
  );
}
