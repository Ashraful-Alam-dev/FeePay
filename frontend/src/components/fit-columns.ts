"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ST_ColumnDef, ST_RowData } from "@/components/ui/shadcn-table";

/** Grid width a column needs when it has no `size` of its own. */
export const DEFAULT_COLUMN_SIZE = 130;

type Fit = { priority?: number };

/**
 * Shows only whole columns: measures the box the table sits in and hides the least
 * important columns until the rest fit, so nothing is cut off at the edge and there is
 * no sideways scrolling. Importance is `meta.priority` (0 = always shown, higher = hidden
 * first); without one, earlier columns win. Re-checks whenever the box resizes.
 */
export function useFitColumns<T extends ST_RowData>(columns: ST_ColumnDef<T>[], { min = 2 } = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const columnVisibility = useMemo(() => {
    if (width === null) return {};
    const cols = columns.map((c, i) => {
      const def = c as ST_ColumnDef<T> & { accessorKey?: string; meta?: Fit };
      return {
        id: String(def.id ?? def.accessorKey ?? i),
        size: Math.max(def.size ?? DEFAULT_COLUMN_SIZE, def.minSize ?? 0),
        priority: def.meta?.priority ?? i,
        index: i,
      };
    });
    const visible = new Set(cols.map((c) => c.id));
    let total = cols.reduce((t, c) => t + c.size, 0);
    // Drop the least important first (ties: the later column goes first).
    const order = [...cols].sort((a, b) => b.priority - a.priority || b.index - a.index);
    for (const c of order) {
      // A few px spare for the table frame's border and rounding.
      if (total <= width - 8 || visible.size <= min) break;
      visible.delete(c.id);
      total -= c.size;
    }
    return Object.fromEntries(cols.map((c) => [c.id, visible.has(c.id)]));
  }, [columns, width, min]);

  const hidden = Object.values(columnVisibility).filter((v) => !v).length;
  return { ref, columnVisibility, hidden };
}
