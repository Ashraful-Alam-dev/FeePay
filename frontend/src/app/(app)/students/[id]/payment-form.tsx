"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bdt, monthLabel } from "@/lib/format";
import { feeTypeLabel, type Invoice } from "@/lib/types";
import { recordPayment, type PaymentState } from "./actions";

const METHODS = [
  ["cash", "Cash"],
  ["bkash", "bKash"],
  ["nagad", "Nagad"],
  ["bank", "Bank"],
] as const;

/** remaining = due + late fee − paid, in paisa (integers), never floats. */
function remaining(i: Invoice): string {
  const p = (s: string) => {
    const [a, b = ""] = s.split(".");
    return BigInt(a) * BigInt(100) + BigInt((b + "00").slice(0, 2));
  };
  const r = p(i.amountDue) + p(i.lateFee) - p(i.amountPaid);
  return `${r / BigInt(100)}.${(r % BigInt(100)).toString().padStart(2, "0")}`;
}

/**
 * One Idempotency-Key per open form, created once and reused on every retry of the
 * same payment. A double-click or a retry after a timeout can't pay twice.
 * The button is disabled while sending. No optimistic update: the numbers change
 * only after the server has committed and the page re-renders.
 */
export function PaymentForm({ studentId, invoices }: { studentId: string; invoices: Invoice[] }) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [invoiceId, setInvoiceId] = useState(invoices[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("cash");
  const [state, setState] = useState<PaymentState | null>(null);
  const [sending, startTransition] = useTransition();

  if (invoices.length === 0) return <p className="text-sm text-muted-foreground">Nothing to pay. All invoices are paid.</p>;

  const selected = invoices.find((i) => i.id === invoiceId) ?? invoices[0];
  const changed = (fn: () => void) => () => {
    fn();
    setKey(crypto.randomUUID()); // a different payment gets a new key
    setState(null);
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount)) {
      setState({ ok: false, message: 'Enter an amount like "500" or "500.50"', retryable: false });
      return;
    }
    startTransition(async () => {
      const result = await recordPayment({ studentId, invoiceId: selected.id, amount, method, idempotencyKey: key });
      setState(result);
      if (result.ok) {
        setAmount("");
        setKey(crypto.randomUUID()); // this payment is done; the next one is new
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="invoice">Invoice</Label>
        <select
          id="invoice"
          className="h-9 rounded-md border bg-background px-3 text-sm"
          value={selected.id}
          onChange={(e) => changed(() => setInvoiceId(e.target.value))()}
        >
          {invoices.map((i) => (
            <option key={i.id} value={i.id}>
              {monthLabel(i.period)} · {feeTypeLabel(i.feeType)}{i.title ? ` (${i.title})` : ""} · {i.status} · owes {bdt(remaining(i))}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="amount">Amount (BDT)</Label>
        <Input
          id="amount"
          inputMode="decimal"
          placeholder={remaining(selected)}
          value={amount}
          onChange={(e) => changed(() => setAmount(e.target.value.trim()))()}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="method">Method</Label>
        <select
          id="method"
          className="h-9 rounded-md border bg-background px-3 text-sm"
          value={method}
          onChange={(e) => changed(() => setMethod(e.target.value))()}
        >
          {METHODS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </div>
      <Button type="submit" disabled={sending || !amount}>
        {sending ? "Saving…" : state && !state.ok && state.retryable ? "Retry payment" : "Record payment"}
      </Button>
      {state && (
        <p role="status" className={`text-sm ${state.ok ? "text-emerald-700" : "text-destructive"}`}>{state.message}</p>
      )}
    </form>
  );
}
