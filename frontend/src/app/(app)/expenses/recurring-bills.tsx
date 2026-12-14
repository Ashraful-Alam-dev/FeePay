"use client";

import { CalendarClock, Plus, Repeat } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { send } from "@/hooks/use-cursor-list";
import { bdt } from "@/lib/format";
import { categoryLabel, EXPENSE_CATEGORIES, type RecurringBill } from "@/lib/types";

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/**
 * Admin: monthly bills (rent, internet). On the 1st at 00:30 the scheduler adds each
 * active one as an approved expense for that month; "Create now" does the same, safely
 * (a month is never created twice).
 */
export function RecurringBills({ onGenerated }: { onGenerated: () => void }) {
  const [bills, setBills] = useState<RecurringBill[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => send<RecurringBill[]>("/api/recurring-bills").then(setBills, (e: Error) => toast.error(e.message)), []);
  useEffect(() => void load(), [load]);

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await send("/api/recurring-bills", {
        method: "POST",
        json: { category: f.get("category"), vendor: f.get("vendor"), amount: String(f.get("amount")).trim(), dueDay: Number(f.get("dueDay")) },
      });
      toast.success("Recurring bill saved. It will be raised on the 1st of each month.");
      setOpen(false);
      void load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(b: RecurringBill) {
    try {
      await send(`/api/recurring-bills/${b.id}`, { method: "PATCH", json: { active: !b.active } });
      toast.success(b.active ? `${b.vendor} paused` : `${b.vendor} active again`);
      void load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function generate() {
    try {
      const r = await send<{ created: number; total: number; period: string }>("/api/recurring-bills/generate", { method: "POST" });
      toast.success(r.created ? `${r.created} bills created for ${r.period.slice(0, 7)}` : `This month's bills already exist (${r.total} active).`);
      onGenerated();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const monthly = (bills ?? []).filter((b) => b.active).reduce((t, b) => t + Math.round(Number(b.amount) * 100), 0);

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Repeat className="size-4" /> Monthly bills</CardTitle>
        <CardDescription>
          {bills ? `${bills.filter((b) => b.active).length} active · ${bdt((monthly / 100).toFixed(2))} a month · created on the 1st` : "Loading…"}
        </CardDescription>
        <CardAction className="flex gap-2">
          <Button size="sm" variant="outline" onClick={generate}><CalendarClock /> Create this month now</Button>
          <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
            <DialogTrigger render={<Button size="sm" />}><Plus /> Add</DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>New monthly bill</DialogTitle>
                <DialogDescription>Created automatically every month as an approved expense.</DialogDescription>
              </DialogHeader>
              <form id="new-bill" onSubmit={add} className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="b-cat">Category</Label>
                  <NativeSelect id="b-cat" name="category" defaultValue="rent" className="w-full">
                    {EXPENSE_CATEGORIES.map((c) => <NativeSelectOption key={c.value} value={c.value}>{c.label}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="b-vendor">Vendor</Label>
                  <Input id="b-vendor" name="vendor" required minLength={2} placeholder="e.g. Link3" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="b-amount">Amount (BDT)</Label>
                  <Input id="b-amount" name="amount" required inputMode="decimal" pattern="\d{1,10}(\.\d{1,2})?" placeholder="1500" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="b-day">Due on day</Label>
                  <Input id="b-day" name="dueDay" type="number" min={1} max={28} defaultValue={5} required />
                </div>
              </form>
              <DialogFooter>
                <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
                <Button type="submit" form="new-bill" disabled={busy}>{busy ? "Saving…" : "Add bill"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardAction>
      </CardHeader>
      <CardContent>
        {!bills ? (
          <div className="grid gap-2">{[0, 1].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : bills.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
            No monthly bills yet. Add rent or internet once; they appear every month by themselves.
          </p>
        ) : (
          <ul className="divide-y">
            {bills.map((b) => (
              <li key={b.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className={b.active ? "font-medium" : "font-medium text-muted-foreground line-through"}>{b.vendor}</p>
                  <p className="text-xs text-muted-foreground">{categoryLabel(b.category)} · due on the {ordinal(b.dueDay)}</p>
                </div>
                <span className="tabular-nums">{bdt(b.amount)}</span>
                <Switch checked={b.active} onCheckedChange={() => toggle(b)} aria-label={`${b.vendor} active`} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
