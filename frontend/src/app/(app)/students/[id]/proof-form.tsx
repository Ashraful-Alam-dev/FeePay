"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bdt, monthLabel } from "@/lib/format";
import { feeTypeLabel, type Invoice } from "@/lib/types";
import { payFromProof } from "./actions";

/** Upload a bKash / Nagad / bank screenshot; the amount and TrxID are read and approved automatically. */
export function ProofForm({ studentId, invoices }: { studentId: string; invoices: Invoice[] }) {
  const [state, action, pending] = useActionState(payFromProof, null);
  if (invoices.length === 0) return <p className="text-sm text-muted-foreground">Nothing to pay.</p>;
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="studentId" value={studentId} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="proof-invoice">Invoice</Label>
        <select id="proof-invoice" name="invoiceId" className="h-9 rounded-md border bg-background px-3 text-sm">
          {invoices.map((i) => (
            <option key={i.id} value={i.id}>{monthLabel(i.period)} · {feeTypeLabel(i.feeType)}{i.title ? ` (${i.title})` : ""} · {i.status} · due {bdt(i.amountDue)}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="proof">Transaction screenshot</Label>
        <Input id="proof" name="proof" type="file" accept="image/png,image/jpeg,image/webp" required />
        <p className="text-xs text-muted-foreground">Must show the TrxID and the amount. Approved instantly.</p>
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Reading screenshot…" : "Upload and pay"}</Button>
      {state && <p role="status" className={`text-sm ${state.ok ? "text-emerald-700" : "text-destructive"}`}>{state.message}</p>}
    </form>
  );
}
