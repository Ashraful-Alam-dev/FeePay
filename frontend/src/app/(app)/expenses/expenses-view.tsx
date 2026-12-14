"use client";

import { AlertTriangle, CheckCircle2, Clock, Paperclip, Receipt, Repeat, Wallet } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@/components/jobs/job-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { send, useCursorList } from "@/hooks/use-cursor-list";
import { bdt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { categoryLabel, EXPENSE_CATEGORIES, type ExpenseDetail, type ExpenseRow, type ExpenseSummary } from "@/lib/types";
import { ExpenseSheet } from "./expense-sheet";
import { NewExpenseDialog } from "./new-expense-dialog";

const STATUSES = [
  { value: "", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
] as const;

export function ExpensesView({ isAdmin }: { isAdmin: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [category, setCategory] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [open, setOpen] = useState<string | null>(params.get("open"));
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);

  const query = useMemo(() => {
    const q = new URLSearchParams({ limit: "20" });
    if (status) q.set("status", status);
    if (category) q.set("category", category);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (deleted) q.set("deleted", "true");
    return q.toString();
  }, [status, category, from, to, deleted]);

  const list = useCursorList<ExpenseRow>(`/api/expenses?${query}`);

  const loadSummary = useCallback(() => {
    const q = new URLSearchParams();
    if (category) q.set("category", category);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    send<ExpenseSummary>(`/api/expenses/summary?${q}`).then(setSummary, () => undefined);
  }, [category, from, to]);
  useEffect(loadSummary, [loadSummary]);

  const changed = (e: ExpenseDetail) => {
    const row: ExpenseRow = {
      ...e,
      recurring: !!e.recurringBillId,
      submittedBy: e.submittedByName,
      approvedBy: e.approvedByName,
      files: e.files.length,
    };
    // Leaves the list if it no longer matches the filter (e.g. approved under "Pending").
    if ((status && row.status !== status) || (!!row.deletedAt !== deleted)) list.drop(row.id);
    else list.patch(row);
    loadSummary();
  };

  const filtered = status || category || from || to || deleted;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Expenses</h1>
          <p className="text-sm text-muted-foreground">
            {isAdmin
              ? "Review submitted expenses, approve or reject them, and record payments."
              : "Submit bills and purchases with their receipts for administrator approval."}
          </p>
        </div>
        <NewExpenseDialog
          isAdmin={isAdmin}
          onCreated={(e) => {
            if ((!status || status === "pending") && !deleted)
              list.prepend({ ...e, recurring: false, submittedBy: e.submittedByName, approvedBy: null, files: e.files.length });
            loadSummary();
          }}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard icon={Clock} tone="amber" label="Waiting approval" data={summary?.pending} onClick={() => setStatus("pending")} />
        <SummaryCard icon={CheckCircle2} tone="sky" label="Approved, unpaid" data={summary?.approved} onClick={() => setStatus("approved")} />
        <SummaryCard icon={Wallet} tone="emerald" label="Paid" data={summary?.paid} onClick={() => setStatus("paid")} />
        <SummaryCard icon={AlertTriangle} tone="red" label="Due within 3 days" data={summary?.dueSoon} />
      </div>

      <Card size="sm">
        <CardContent className="@container/list flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div role="tablist" aria-label="Status" className="flex rounded-lg bg-muted p-0.5">
              {STATUSES.map((s) => (
                <button
                  key={s.value}
                  role="tab"
                  aria-selected={status === s.value}
                  onClick={() => setStatus(s.value)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-sm transition",
                    status === s.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="grid gap-1">
              <Label htmlFor="f-cat" className="text-xs text-muted-foreground">Category</Label>
              <NativeSelect id="f-cat" size="sm" value={category} onChange={(e) => setCategory(e.target.value)}>
                <NativeSelectOption value="">All categories</NativeSelectOption>
                {EXPENSE_CATEGORIES.map((c) => <NativeSelectOption key={c.value} value={c.value}>{c.label}</NativeSelectOption>)}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="f-from" className="text-xs text-muted-foreground">Due from</Label>
              <Input id="f-from" type="date" className="h-7 w-36" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="f-to" className="text-xs text-muted-foreground">to</Label>
              <Input id="f-to" type="date" className="h-7 w-36" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            {isAdmin && (
              <label className="flex items-center gap-2 pb-1 text-sm text-muted-foreground">
                <Switch checked={deleted} onCheckedChange={setDeleted} /> Deleted
              </label>
            )}
            {filtered && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStatus("");
                  setCategory("");
                  setFrom("");
                  setTo("");
                  setDeleted(false);
                }}
              >
                Clear
              </Button>
            )}
          </div>

          {list.error && <p className="text-sm text-destructive">{list.error}</p>}

          {/* Table on wider screens */}
          <div className="hidden @3xl/list:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Due</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden @4xl/list:table-cell">Submitted by</TableHead>
                  <TableHead className="w-10"><Paperclip className="size-3.5" aria-label="Files" /></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.loading &&
                  Array.from({ length: 6 }, (_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 7 }, (_, j) => (
                        <TableCell key={j} className={j === 5 ? "hidden @4xl/list:table-cell" : undefined}><Skeleton className="h-4" style={{ width: `${[70, 80, 120, 70, 60, 70, 16][j]}px` }} /></TableCell>
                      ))}
                    </TableRow>
                  ))}
                {!list.loading &&
                  list.items.map((e) => (
                    <TableRow key={e.id} className="cursor-pointer" onClick={() => setOpen(e.id)} aria-expanded={open === e.id}>
                      <TableCell className="tabular-nums">{e.dueDate}</TableCell>
                      <TableCell>
                        <span className="flex items-center gap-1.5">
                          {categoryLabel(e.category)}
                          {e.recurring && <Repeat className="size-3.5 text-muted-foreground" aria-label="Monthly bill" />}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-56 truncate font-medium">{e.vendor}</TableCell>
                      <TableCell className="text-right tabular-nums">{bdt(e.amount)}</TableCell>
                      <TableCell><StatusBadge status={e.deletedAt ? "skipped" : e.status} label={e.deletedAt ? "Deleted" : undefined} /></TableCell>
                      <TableCell className="hidden text-muted-foreground @4xl/list:table-cell">{e.submittedBy}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">{e.files || ""}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>

          {/* Cards on phones */}
          <ul className="grid gap-2 @3xl/list:hidden">
            {list.loading && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 w-full" />)}
            {!list.loading &&
              list.items.map((e) => (
                <li key={e.id}>
                  <button onClick={() => setOpen(e.id)} className="flex w-full flex-col gap-1 rounded-lg border p-3 text-left hover:bg-muted/40">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{e.vendor}</span>
                      <span className="tabular-nums">{bdt(e.amount)}</span>
                    </span>
                    <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>{categoryLabel(e.category)} · due {e.dueDate}</span>
                      <StatusBadge status={e.deletedAt ? "skipped" : e.status} label={e.deletedAt ? "Deleted" : undefined} />
                    </span>
                  </button>
                </li>
              ))}
          </ul>

          {!list.loading && list.items.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <Receipt className="size-8 text-muted-foreground" />
              <p className="font-medium">{filtered ? "No expenses match these filters" : "No expenses yet"}</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {filtered
                  ? "Adjust the status or date range, or clear the filters."
                  : isAdmin
                    ? "Expenses submitted by staff, and those you record, will appear here for review."
                    : "Use “New expense” to submit a bill or purchase. Attach the receipt for administrator approval."}
              </p>
            </div>
          )}

          {list.hasMore && (
            <Button variant="outline" className="self-center" disabled={list.loadingMore} onClick={list.loadMore}>
              {list.loadingMore ? "Loading…" : "Load more"}
            </Button>
          )}
        </CardContent>
      </Card>

      <ExpenseSheet
        id={open}
        isAdmin={isAdmin}
        onClose={() => {
          setOpen(null);
          if (params.get("open")) router.replace("/expenses");
        }}
        onChanged={changed}
      />
    </div>
  );
}

const TONES = {
  amber: "bg-amber-100 text-amber-700",
  sky: "bg-sky-100 text-sky-700",
  emerald: "bg-emerald-100 text-emerald-700",
  red: "bg-red-100 text-red-700",
};

function SummaryCard({
  icon: Icon,
  tone,
  label,
  data,
  onClick,
}: {
  icon: typeof Clock;
  tone: keyof typeof TONES;
  label: string;
  data?: { count: number; total: string };
  onClick?: () => void;
}) {
  const body = (
    <Card size="sm" className={cn("h-full", onClick && "transition hover:ring-foreground/20")}>
      <CardContent className="flex items-start gap-3">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", TONES[tone])}>
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          {data ? (
            <>
              <p className="text-base font-semibold tabular-nums sm:text-lg">{bdt(data.total)}</p>
              <p className="text-xs text-muted-foreground">{data.count} {data.count === 1 ? "bill" : "bills"}</p>
            </>
          ) : (
            <>
              <Skeleton className="mt-1 h-6 w-24" />
              <Skeleton className="mt-1 h-3 w-12" />
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
  return onClick ? <button onClick={onClick} className="text-left">{body}</button> : body;
}
