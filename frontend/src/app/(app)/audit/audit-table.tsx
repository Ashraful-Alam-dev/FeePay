"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useTransition } from "react";
import { BASIC, ShadcnTable, useShadcnTable, type ST_ColumnDef } from "@/components/data-table";
import type { ST_TableOptions } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { dateTime } from "@/lib/format";
import type { AuditPage, AuditRow } from "@/lib/types";

const columns: ST_ColumnDef<AuditRow>[] = [
  {
    accessorKey: "createdAt",
    header: "When",
    Cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{dateTime(row.original.createdAt)}</span>,
  },
  { accessorKey: "actor", header: "Who" },
  {
    accessorKey: "outcome",
    header: "Result",
    Cell: ({ row }) =>
      row.original.outcome === "success" ? (
        <Badge variant="secondary" className="bg-emerald-50 text-emerald-700">Done</Badge>
      ) : (
        <Badge variant="destructive">Failed</Badge>
      ),
  },
  {
    accessorKey: "message",
    header: "What happened",
    Cell: ({ row }) => <span className="whitespace-normal">{row.original.message}</span>,
  },
];

/** Same pattern as the student list: page, search and filter live in the URL, the API does the work. */
export function AuditTable({ page, q, outcome }: { page: AuditPage; q: string; outcome: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const pagination = useMemo(() => ({ pageIndex: page.page - 1, pageSize: page.pageSize }), [page.page, page.pageSize]);

  const go = (next: Record<string, string>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    startTransition(() => router.replace(`${pathname}?${sp.toString()}`, { scroll: false }));
  };

  const table = useShadcnTable<AuditRow>({
    ...BASIC,
    columns,
    data: page.items,
    getRowId: (r: AuditRow) => r.id,
    enableSorting: false,
    manualPagination: true,
    manualFiltering: true,
    rowCount: page.total,
    enableGlobalFilter: true,
    positionGlobalFilter: "left",
    initialState: { showGlobalFilter: true },
    state: { pagination, globalFilter: q, isLoading: pending, showProgressBars: pending },
    onPaginationChange: (updater: unknown) => {
      const n = typeof updater === "function" ? (updater as (p: typeof pagination) => typeof pagination)(pagination) : (updater as typeof pagination);
      go({ page: String(n.pageIndex + 1), pageSize: String(n.pageSize) });
    },
    onGlobalFilterChange: (value: unknown) => {
      const text = typeof value === "string" ? value : "";
      if (text !== q) go({ q: text, page: "1" });
    },
    renderTopToolbarCustomActions: () => (
      <NativeSelect
        size="sm"
        aria-label="Show"
        value={outcome}
        onChange={(e) => go({ outcome: e.target.value, page: "1" })}
      >
        <NativeSelectOption value="">Everything</NativeSelectOption>
        <NativeSelectOption value="success">Only done</NativeSelectOption>
        <NativeSelectOption value="failed">Only failed</NativeSelectOption>
      </NativeSelect>
    ),
    localization: { noRecordsToDisplay: q || outcome ? "Nothing matches this search." : "Nothing has happened yet." },
  } as unknown as ST_TableOptions<AuditRow>);

  return <ShadcnTable table={table} />;
}
