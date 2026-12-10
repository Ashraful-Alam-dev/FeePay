"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useTransition } from "react";
import { BASIC, ShadcnTable, useShadcnTable, type ST_ColumnDef } from "@/components/data-table";
import type { ST_TableOptions } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import type { StudentPage, StudentRow } from "@/lib/types";

const columns: ST_ColumnDef<StudentRow>[] = [
  {
    accessorKey: "studentCode",
    header: "Code",
    Cell: ({ row }) => (
      <Link className="font-medium underline-offset-4 hover:underline" href={`/students/${row.original.id}`}>
        {row.original.studentCode}
      </Link>
    ),
  },
  { accessorKey: "name", header: "Name" },
  { accessorKey: "batch", header: "Batch" },
  { accessorKey: "feePlan", header: "Fee plan" },
  { accessorKey: "guardianPhone", header: "Guardian phone" },
  {
    accessorKey: "status",
    header: "Status",
    Cell: ({ row }) => (
      <Badge variant={row.original.status === "active" ? "secondary" : "outline"}>{row.original.status}</Badge>
    ),
  },
];

/**
 * Server-side pagination and search (concept 4): the page and the search text live in the
 * URL. Changing them navigates; the server component fetches that one page from the API,
 * and PostgreSQL does the filtering with its indexes. The table only displays it.
 */
export function StudentsTable({ page, q }: { page: StudentPage; q: string }) {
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
    state: { pagination, globalFilter: q, isLoading: pending, showProgressBars: pending },
    onPaginationChange: (updater: unknown) => {
      const nextState = typeof updater === "function" ? (updater as (p: typeof pagination) => typeof pagination)(pagination) : (updater as typeof pagination);
      go({ page: nextState.pageIndex + 1, pageSize: nextState.pageSize });
    },
    onGlobalFilterChange: (value: unknown) => {
      const text = typeof value === "string" ? value : "";
      if (text !== q) go({ q: text });
    },
    localization: { noRecordsToDisplay: q ? `No student matches "${q}"` : "No students yet. Import a CSV to add some." },
  } as unknown as ST_TableOptions<StudentRow>);

  return <ShadcnTable table={table} />;
}
