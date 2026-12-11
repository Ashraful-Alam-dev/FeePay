"use client";

import { Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FEE_TYPES, type FeeType } from "@/lib/types";
import { addInvoice, type PaymentState } from "./actions";

const inTwoWeeks = () => new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);

/** "Add invoice": tuition, admission, exam, transport or other, with its own amount and due date. */
export function AddInvoiceDialog({ studentId, tuitionAmount }: { studentId: string; tuitionAmount: string }) {
  const [open, setOpen] = useState(false);
  const [feeType, setFeeType] = useState<FeeType>("exam");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState(inTwoWeeks);
  const [state, setState] = useState<PaymentState | null>(null);
  const [saving, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      setState({ ok: false, message: 'Enter an amount like "500" or "500.50"', retryable: false });
      return;
    }
    start(async () => {
      const r = await addInvoice({ studentId, feeType, title, amount, dueDate });
      setState(r);
      if (r.ok) {
        toast.success(r.message);
        setOpen(false);
        setTitle("");
        setAmount("");
        setState(null);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <Plus /> Add invoice
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Add invoice</DialogTitle>
            <DialogDescription>Bill this student for tuition or a one-off fee.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label>Fee type</Label>
            <div className="flex flex-wrap gap-2">
              {FEE_TYPES.map((f) => (
                <Button
                  key={f.value}
                  type="button"
                  size="sm"
                  variant={feeType === f.value ? "default" : "outline"}
                  onClick={() => {
                    setFeeType(f.value);
                    if (f.value === "tuition" && !amount) setAmount(tuitionAmount);
                  }}
                >
                  {f.label}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="inv-title">Description (optional)</Label>
            <Input id="inv-title" maxLength={80} placeholder="e.g. Mid-term exam" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="inv-amount">Amount (BDT)</Label>
              <Input id="inv-amount" inputMode="decimal" placeholder="500" value={amount} onChange={(e) => setAmount(e.target.value.trim())} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="inv-due">Due date</Label>
              <Input id="inv-due" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>
          {state && !state.ok && <p role="status" className="text-sm text-destructive">{state.message}</p>}
          <DialogFooter>
            <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Add invoice"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
