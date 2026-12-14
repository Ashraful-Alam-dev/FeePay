"use client";

import { useRef, useState, useTransition } from "react";
import { ScanText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bdt, monthLabel } from "@/lib/format";
import { feeTypeLabel, type Invoice } from "@/lib/types";
import { readProof, recordPayment, type PaymentState } from "./actions";

const METHODS = [
  ["cash", "Cash"],
  ["bkash", "bKash"],
  ["nagad", "Nagad"],
  ["bank", "Bank"],
] as const;

/** "1500.5" → 150050n paisa (integers), never floats. */
const paisa = (s: string) => {
  const [a, b = ""] = s.split(".");
  return BigInt(a || "0") * BigInt(100) + BigInt((b + "00").slice(0, 2));
};
const taka = (r: bigint) => `${r / BigInt(100)}.${(r % BigInt(100)).toString().padStart(2, "0")}`;

/** remaining = due + late fee − paid. */
function remaining(i: Invoice): string {
  return taka(paisa(i.amountDue) + paisa(i.lateFee) - paisa(i.amountPaid));
}

/**
 * A screenshot only fills in the amount, method and TrxID; staff check them and press
 * "Record payment" themselves (no automatic approval).
 * One Idempotency-Key per open form, reused on every retry, so a double-click or a
 * retry after a timeout can't pay twice. No optimistic update: the numbers only change
 * after the server commits and the page re-renders.
 */
export function PaymentForm({ studentId, invoices }: { studentId: string; invoices: Invoice[] }) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [invoiceId, setInvoiceId] = useState(invoices[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("cash");
  const [trxId, setTrxId] = useState("");
  const [state, setState] = useState<PaymentState | null>(null);
  const [scan, setScan] = useState<{ ok: boolean; message: string } | null>(null);
  const [refund, setRefund] = useState<string | null>(null);
  const [sending, startTransition] = useTransition();
  const [reading, startReading] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  if (invoices.length === 0) return <p className="text-sm text-muted-foreground">No outstanding invoices. This account is fully settled.</p>;

  const selected = invoices.find((i) => i.id === invoiceId) ?? invoices[0];
  const changed = (fn: () => void) => () => {
    fn();
    setRefund(null);
    setKey(crypto.randomUUID()); // a different payment gets a new key
    setState(null);
  };

  // One screenshot pays one due: a bigger transfer settles this invoice and the rest is
  // handed back to the guardian (the API records it as the payment's extra amount).
  const validAmount = /^\d{1,10}(\.\d{1,2})?$/.test(amount);
  const over = validAmount ? paisa(amount) - paisa(remaining(selected)) : BigInt(0);
  const hasTrx = method !== "cash" && trxId.trim().length > 0;

  function fillFromScreenshot(file: File | undefined) {
    if (!file) return;
    const body = new FormData();
    body.set("proof", file);
    setScan(null);
    startReading(async () => {
      const read = await readProof(body);
      if (!read.ok) {
        setScan({ ok: false, message: read.message });
        toast.error(read.message);
        return;
      }
      changed(() => {
        if (read.amount) setAmount(read.amount);
        setMethod(read.method);
        setTrxId(read.trxId ?? "");
      })();
      const missing = [!read.amount && "amount", !read.trxId && "TrxID"].filter(Boolean).join(" and ");
      setScan({
        ok: true,
        message: missing
          ? `Filled in what we could read. Enter the ${missing} by hand, then record the payment.`
          : "Filled in from the screenshot. Check the values, then record the payment.",
      });
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount)) {
      setState({ ok: false, message: 'Enter an amount like "500" or "500.50"', retryable: false });
      return;
    }
    const trx = method === "cash" ? "" : trxId.trim().toUpperCase();
    if (trx && !/^[A-Z0-9]{8,20}$/.test(trx)) {
      setState({ ok: false, message: "The TrxID should be 8-20 letters or digits.", retryable: false });
      return;
    }
    startTransition(async () => {
      const result = await recordPayment({ studentId, invoiceId: selected.id, amount, method, trxId: trx || undefined, idempotencyKey: key });
      setState(result);
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
      if (result.ok && result.refund) {
        setRefund(result.refund);
        toast.warning(result.refund, { duration: 15_000 });
      }
      if (result.ok) {
        setAmount("");
        setTrxId("");
        setScan(null);
        if (fileRef.current) fileRef.current.value = "";
        setKey(crypto.randomUUID()); // this payment is done; the next one is new
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-md border border-dashed p-3">
        <Label htmlFor="proof" className="flex items-center gap-2"><ScanText className="size-4" /> Fill from screenshot (optional)</Label>
        <Input
          id="proof"
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={reading || sending}
          onChange={(e) => fillFromScreenshot(e.target.files?.[0])}
        />
        <p className="text-xs text-muted-foreground">
          {reading ? "Reading the screenshot…" : "Upload a bKash, Nagad or bank receipt to fill in the amount, method and transaction ID automatically. No payment is recorded until you confirm."}
        </p>
        {scan && <p role="status" className={`text-xs ${scan.ok ? "text-emerald-700" : "text-destructive"}`}>{scan.message}</p>}
      </div>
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
              {monthLabel(i.period)} · {feeTypeLabel(i.feeType)}{i.title ? ` (${i.title})` : ""}{i.feeType !== "tuition" ? ` · due ${i.dueDate}` : ""} · {i.status} · owes {bdt(remaining(i))}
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
      {method !== "cash" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="trx">Transaction ID (optional)</Label>
          <Input
            id="trx"
            placeholder="e.g. 9BX7K2LQ4M"
            value={trxId}
            onChange={(e) => changed(() => setTrxId(e.target.value.trim().toUpperCase()))()}
          />
          <p className="text-xs text-muted-foreground">Each transaction ID can be applied once only, across all students.</p>
        </div>
      )}
      {over > BigInt(0) && (
        hasTrx ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">
            The transfer is {bdt(taka(over))} more than this due. Recording it pays the invoice in full;
            refund the extra {bdt(taka(over))} to the guardian.
          </p>
        ) : (
          <p className="text-sm text-destructive">More than the {bdt(remaining(selected))} still due. Cash can&apos;t be more than the due.</p>
        )
      )}
      <Button type="submit" disabled={sending || reading || !amount || (over > BigInt(0) && !hasTrx)}>
        {sending ? "Saving…" : state && !state.ok && state.retryable ? "Retry payment" : "Record payment"}
      </Button>
      {state && !state.ok && <p role="status" className="text-sm text-destructive">{state.message}</p>}
      {refund && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm font-medium text-amber-900">
          {refund}
        </p>
      )}
    </form>
  );
}
