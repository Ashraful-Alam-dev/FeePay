"use client";

import {
  ShadcnTable,
  useShadcnTable,
  type ST_ColumnDef,
  type ST_RowData,
  type ST_TableOptions,
} from "@/components/ui/shadcn-table";
import { DEFAULT_COLUMN_SIZE, useFitColumns } from "@/components/fit-columns";

// shadcn-table with only the basics on. Filters, pinning, resizing, selection, editing
// and the rest are switched off here, once.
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
  // Columns start narrow and grow into spare width; useFitColumns hides whole columns
  // that don't fit instead of letting the last one be cut off.
  defaultColumn: { size: DEFAULT_COLUMN_SIZE, minSize: 60 },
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
  const { ref: fitRef, columnVisibility } = useFitColumns(columns);
  const table = useShadcnTable<T>({
    ...BASIC,
    columns,
    data,
    state: { columnVisibility },
    enableSorting: true,
    enableGlobalFilter: false,
    enablePagination: false,
    enableTopToolbar: false,
    enableBottomToolbar: false,
    localization: { noRecordsToDisplay: empty },
  } as ST_TableOptions<T>);
  return (
    <div ref={fitRef} className="min-w-0">
      <ShadcnTable table={table} />
    </div>
  );
}

/** Re-exported so pages only import from here. */
export { useShadcnTable, ShadcnTable, BASIC, useFitColumns };
export type { ST_ColumnDef };
