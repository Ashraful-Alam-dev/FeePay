"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useTransition } from "react";
import { BASIC, ShadcnTable, useFitColumns, useShadcnTable, type ST_ColumnDef } from "@/components/data-table";
import type { ST_TableOptions } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { dateTime } from "@/lib/format";
import { AUDIT_ENTITIES, type AuditPage, type AuditRow } from "@/lib/types";

// Columns default to an equal 180px, which left the message as narrow as the badge.
// Short columns get fixed widths (grow: 0); the message takes the rest of the row and
// shows at most two lines, with the full text on hover.
const columns: ST_ColumnDef<AuditRow>[] = [
  {
    accessorKey: "createdAt",
    header: "When", meta: { priority: 1 },
    size: 170,
    grow: 0,
    Cell: ({ row }) => <span className="whitespace-nowrap tabular-nums text-muted-foreground">{dateTime(row.original.createdAt)}</span>,
  },
  {
    accessorKey: "actor",
    header: "Who", meta: { priority: 3 },
    size: 160,
    grow: 0,
    Cell: ({ row }) => (
      <span className="block truncate" title={row.original.actor}>
        {row.original.actor}
      </span>
    ),
  },
  {
    accessorKey: "outcome",
    header: "Result", meta: { priority: 2 },
    size: 100,
    grow: 0,
    Cell: ({ row }) =>
      row.original.outcome === "success" ? (
        <Badge variant="secondary" className="bg-emerald-50 text-emerald-700">
          Done
        </Badge>
      ) : (
        <Badge variant="destructive">Failed</Badge>
      ),
  },
  {
    accessorKey: "message",
    header: "What happened", meta: { priority: 0 },
    size: 280, // grows into spare width
    minSize: 240,
    Cell: ({ row }) => (
      <div className="flex flex-col gap-1">
        <span className="line-clamp-2 whitespace-normal leading-snug" title={row.original.message}>
          {row.original.message}
        </span>
        <Changes before={row.original.before} after={row.original.after} />
      </div>
    ),
  },
];

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
const label = (k: string) => k.replace(/([A-Z])/g, " $1").toLowerCase();

/** Before → after for each changed field (salary, expense status, payment...). */
function Changes({ before, after }: { before: AuditRow["before"]; after: AuditRow["after"] }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (!keys.length) return null;
  return (
    <ul className="flex flex-wrap gap-1">
      {keys.slice(0, 6).map((k) => (
        <li key={k} className="rounded bg-muted px-1.5 py-0.5 text-xs whitespace-nowrap">
          <span className="text-muted-foreground">{label(k)}: </span>
          {before && k in before && (
            <>
              <span className="text-red-700 line-through decoration-red-300">{show(before[k])}</span>
              {" → "}
            </>
          )}
          <span className="font-medium text-emerald-700">{after && k in after ? show(after[k]) : "removed"}</span>
        </li>
      ))}
    </ul>
  );
}

/** Same pattern as the student list: page, search and filter live in the URL, the API does the work. */
export function AuditTable({ page, q, outcome, entity }: { page: AuditPage; q: string; outcome: string; entity: string }) {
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

  const { ref: fitRef, columnVisibility } = useFitColumns(columns, { min: 1 });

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
    state: { columnVisibility,
      pagination,
      globalFilter: q,
      isLoading: pending,
      showProgressBars: pending,
    },
    onPaginationChange: (updater: unknown) => {
      const n = typeof updater === "function" ? (updater as (p: typeof pagination) => typeof pagination)(pagination) : (updater as typeof pagination);
      go({ page: String(n.pageIndex + 1), pageSize: String(n.pageSize) });
    },
    onGlobalFilterChange: (value: unknown) => {
      const text = typeof value === "string" ? value : "";
      if (text !== q) go({ q: text, page: "1" });
    },
    renderTopToolbarCustomActions: () => (
      <div className="flex flex-wrap gap-2">
        <NativeSelect size="sm" aria-label="Kind of record" value={entity} onChange={(e) => go({ entity: e.target.value, page: "1" })}>
          <NativeSelectOption value="">All records</NativeSelectOption>
          {Object.entries(AUDIT_ENTITIES).map(([v, l]) => (
            <NativeSelectOption key={v} value={v}>
              {l}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect size="sm" aria-label="Show" value={outcome} onChange={(e) => go({ outcome: e.target.value, page: "1" })}>
          <NativeSelectOption value="">Everything</NativeSelectOption>
          <NativeSelectOption value="success">Only done</NativeSelectOption>
          <NativeSelectOption value="failed">Only failed</NativeSelectOption>
        </NativeSelect>
      </div>
    ),
    localization: {
      noRecordsToDisplay: q || outcome || entity ? "No entries match your search." : "No activity has been recorded yet.",
    },
  } as unknown as ST_TableOptions<AuditRow>);

  return (
    <div ref={fitRef} className="min-w-0">
      <ShadcnTable table={table} />
    </div>
  );
}
