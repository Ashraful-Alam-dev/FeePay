"use client";

import { SortableTable, type ST_ColumnDef } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { bdt, dateTime, monthLabel } from "@/lib/format";
import { feeTypeLabel, type Invoice, type InvoiceStatus, type LedgerEntry } from "@/lib/types";

const statusVariant: Record<InvoiceStatus, "default" | "secondary" | "destructive" | "outline"> = {
  paid: "secondary",
  partial: "outline",
  unpaid: "outline",
  overdue: "destructive",
};

// Module scope = stable columns (the table re-renders forever otherwise).
const invoiceColumns: ST_ColumnDef<Invoice>[] = [
  { accessorKey: "period", header: "Month", size: 110, meta: { priority: 0 }, Cell: ({ row }) => monthLabel(row.original.period) },
  {
    accessorKey: "feeType",
    header: "Fee type", size: 170, meta: { priority: 1 },
    Cell: ({ row }) => (
      <span className="flex flex-col">
        <span>{feeTypeLabel(row.original.feeType)}</span>
        {row.original.title && <span className="text-xs text-muted-foreground">{row.original.title}</span>}
      </span>
    ),
  },
  { accessorKey: "dueDate", header: "Due", size: 110, meta: { priority: 4 } },
  { accessorKey: "amountDue", header: "Fee", size: 110, meta: { priority: 5 }, Cell: ({ row }) => bdt(row.original.amountDue) },
  { accessorKey: "lateFee", header: "Late fee", size: 100, meta: { priority: 7 }, Cell: ({ row }) => bdt(row.original.lateFee) },
  { accessorKey: "amountPaid", header: "Paid", size: 110, meta: { priority: 3 }, Cell: ({ row }) => bdt(row.original.amountPaid) },
  {
    accessorKey: "status",
    header: "Status", size: 100, meta: { priority: 2 },
    Cell: ({ row }) => <Badge variant={statusVariant[row.original.status]}>{row.original.status}</Badge>,
  },
];

const ledgerColumns: ST_ColumnDef<LedgerEntry>[] = [
  { accessorKey: "createdAt", header: "When", size: 160, meta: { priority: 1 }, Cell: ({ row }) => dateTime(row.original.createdAt) },
  { accessorKey: "period", header: "Invoice", size: 200, meta: { priority: 3 }, Cell: ({ row }) => `${monthLabel(row.original.period)} · ${feeTypeLabel(row.original.feeType)}` },
  { accessorKey: "type", header: "Type", size: 100, meta: { priority: 2 } },
  { accessorKey: "amount", header: "Amount", size: 120, meta: { priority: 0 }, Cell: ({ row }) => bdt(row.original.amount) },
  { accessorKey: "balanceAfter", header: "Balance after", size: 130, meta: { priority: 4 }, Cell: ({ row }) => bdt(row.original.balanceAfter) },
];

export function InvoicesTable({ data }: { data: Invoice[] }) {
  return <SortableTable columns={invoiceColumns} data={data} empty="No invoices have been issued." />;
}

export function LedgerTable({ data }: { data: LedgerEntry[] }) {
  return <SortableTable columns={ledgerColumns} data={data} empty="No ledger entries recorded." />;
}
