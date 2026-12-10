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
  { accessorKey: "period", header: "Month", Cell: ({ row }) => monthLabel(row.original.period) },
  {
    accessorKey: "feeType",
    header: "Fee type",
    Cell: ({ row }) => (
      <span className="flex flex-col">
        <span>{feeTypeLabel(row.original.feeType)}</span>
        {row.original.title && <span className="text-xs text-muted-foreground">{row.original.title}</span>}
      </span>
    ),
  },
  { accessorKey: "dueDate", header: "Due" },
  { accessorKey: "amountDue", header: "Fee", Cell: ({ row }) => bdt(row.original.amountDue) },
  { accessorKey: "lateFee", header: "Late fee", Cell: ({ row }) => bdt(row.original.lateFee) },
  { accessorKey: "amountPaid", header: "Paid", Cell: ({ row }) => bdt(row.original.amountPaid) },
  {
    accessorKey: "status",
    header: "Status",
    Cell: ({ row }) => <Badge variant={statusVariant[row.original.status]}>{row.original.status}</Badge>,
  },
];

const ledgerColumns: ST_ColumnDef<LedgerEntry>[] = [
  { accessorKey: "createdAt", header: "When", Cell: ({ row }) => dateTime(row.original.createdAt) },
  { accessorKey: "period", header: "Invoice", Cell: ({ row }) => `${monthLabel(row.original.period)} · ${feeTypeLabel(row.original.feeType)}` },
  { accessorKey: "type", header: "Type" },
  { accessorKey: "amount", header: "Amount", Cell: ({ row }) => bdt(row.original.amount) },
  { accessorKey: "balanceAfter", header: "Balance after", Cell: ({ row }) => bdt(row.original.balanceAfter) },
];

export function InvoicesTable({ data }: { data: Invoice[] }) {
  return <SortableTable columns={invoiceColumns} data={data} empty="No invoices yet." />;
}

export function LedgerTable({ data }: { data: LedgerEntry[] }) {
  return <SortableTable columns={ledgerColumns} data={data} empty="No ledger entries yet." />;
}
