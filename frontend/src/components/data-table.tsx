"use client";

import {
  ShadcnTable,
  useShadcnTable,
  type ST_ColumnDef,
  type ST_RowData,
  type ST_TableOptions,
} from "@/components/ui/shadcn-table";

/**
 * shadcn-table with only the basics on (spec: "basic use only").
 * Everything else (filters, pinning, resizing, drag, density, full screen,
 * view settings, selection, editing) is switched off here, once.
 */
const BASIC = {
  enableColumnActions: false,
  enableColumnFilters: false,
  enableColumnFilterModes: false,
  enableColumnOrdering: false,
  enableColumnPinning: false,
  enableColumnResizing: false,
  enableDensityToggle: false,
  enableFullScreenToggle: false,
  enableHiding: false,
  enableViewSettings: false,
  enableFilterMatchHighlighting: false,
  enableMultiSort: false,
  enableSortPopover: false,
  enableTableFooter: false,
  enableRowSelection: false,
} as const;

/** Small lists (invoices, ledger, job runs): client-side sorting only, no paging or search. */
export function SortableTable<T extends ST_RowData>({
  columns,
  data,
  empty,
}: {
  columns: ST_ColumnDef<T>[]; // must be stable (module scope or useMemo)
  data: T[]; // must be stable (fetched on the server, or state)
  empty: string;
}) {
  const table = useShadcnTable<T>({
    ...BASIC,
    columns,
    data,
    enableSorting: true,
    enableGlobalFilter: false,
    enablePagination: false,
    enableTopToolbar: false,
    enableBottomToolbar: false,
    localization: { noRecordsToDisplay: empty },
  } as ST_TableOptions<T>);
  return <ShadcnTable table={table} />;
}

/** Re-exported so pages only import from here. */
export { useShadcnTable, ShadcnTable, BASIC };
export type { ST_ColumnDef };
