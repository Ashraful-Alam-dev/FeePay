"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Ban, Undo2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { bdt, dateTime, monthLabel } from "@/lib/format";
import { feeTypeLabel, type StudentPayment } from "@/lib/types";
import { refundPayment, voidPayment } from "./actions";

const METHODS = { cash: "Cash", bkash: "bKash", nagad: "Nagad", bank: "Bank" } as const;

// Display math in paisa (integers), never floats.
const paisa = (v: string) => {
  const [a, b = ""] = v.split(".");
  return BigInt(a || "0") * BigInt(100) + BigInt((b + "00").slice(0, 2));
};
const fmt = (p: bigint) => `${p / BigInt(100)}.${(p % BigInt(100)).toString().padStart(2, "0")}`;

/** Every payment of the student. The batch's staff can refund part of one or void a wrong one. */
export function PaymentsCard({ studentId, payments, canCorrect }: { studentId: string; payments: StudentPayment[]; canCorrect: boolean }) {
  if (!payments.length) return <p className="py-6 text-center text-sm text-muted-foreground">No payments have been recorded.</p>;
  return (
    <ul className="divide-y">
      {payments.map((p) => {
        const refundable = paisa(p.amount) - paisa(p.refunded);
        return (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <p className={`font-medium tabular-nums ${p.voidedAt ? "text-muted-foreground line-through" : ""}`}>
                {bdt(p.amount)} <span className="text-sm font-normal text-muted-foreground">· {METHODS[p.method]}{p.trxId ? ` · ${p.trxId}` : ""}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {monthLabel(p.period)} {feeTypeLabel(p.feeType)} · {dateTime(p.createdAt)} · by {p.recordedBy}
              </p>
              {p.voidedAt && <p className="text-xs text-red-700">Voided: {p.voidReason}</p>}
            </div>
            <div className="flex items-center gap-2">
              {p.voidedAt ? (
                <Badge variant="destructive">Voided</Badge>
              ) : paisa(p.refunded) > BigInt(0) ? (
                <Badge variant="outline">{refundable === BigInt(0) ? "Fully refunded" : `Refunded ${bdt(p.refunded)}`}</Badge>
              ) : null}
              {canCorrect && !p.voidedAt && refundable > BigInt(0) && (
                <>
                  <RefundButton studentId={studentId} payment={p} max={fmt(refundable)} />
                  {paisa(p.refunded) === BigInt(0) && <VoidButton studentId={studentId} payment={p} />}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function RefundButton({ studentId, payment, max }: { studentId: string; payment: StudentPayment; max: string }) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>(payment.method);
  const [reason, setReason] = useState("");
  // One key per dialog: a double click or a retry after a network error refunds once.
  const [key, setKey] = useState(() => crypto.randomUUID());
  // Exact paisa arithmetic, same rule as the server: 0.01 up to what is left of the payment.
  const wellFormed = /^\d{1,10}(\.\d{1,2})?$/.test(amount);
  const value = wellFormed ? paisa(amount) : BigInt(0);
  const inRange = value > BigInt(0) && value <= paisa(max);
  const valid = wellFormed && inRange && reason.trim().length >= 3;
  const leftAfter = paisa(max) - (inRange ? value : BigInt(0));
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="outline">
          <Undo2 /> Refund
        </Button>
      }
      title="Refund this payment?"
      description={
        <>
          Money returned to the guardian. The invoice balance increases by the refunded amount, and the refund is deducted from net collections.
        </>
      }
      confirmLabel="Refund"
      destructive
      disabled={false}
      onConfirm={async () => {
        if (!valid) {
          toast.error(`Enter an amount of up to ${bdt(max)} and a reason.`);
          return false;
        }
        const r = await refundPayment({ studentId, paymentId: payment.id, amount, method, reason, idempotencyKey: key });
        if (!r.ok) {
          toast.error(r.message);
          return false;
        }
        toast.success(r.message);
        setKey(crypto.randomUUID());
        setAmount("");
        setReason("");
      }}
    >
      <div className="grid gap-3">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border bg-muted/30 p-3 text-sm tabular-nums">
          <dt className="text-muted-foreground">Payment</dt>
          <dd className="text-right">{bdt(payment.amount)}</dd>
          <dt className="text-muted-foreground">Already refunded</dt>
          <dd className="text-right">{bdt(payment.refunded)}</dd>
          <dt className="text-muted-foreground">This refund</dt>
          <dd className="text-right">{inRange ? `− ${bdt(fmt(value))}` : "—"}</dd>
          <dt className="border-t pt-1 font-medium">Refundable after this</dt>
          <dd className="border-t pt-1 text-right font-medium">{bdt(fmt(leftAfter))}</dd>
        </dl>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor={`ra-${payment.id}`}>Amount (BDT)</Label>
            <Input
              id={`ra-${payment.id}`}
              inputMode="decimal"
              placeholder={max}
              value={amount}
              aria-invalid={amount !== "" && !(wellFormed && inRange)}
              onChange={(e) => setAmount(e.target.value.trim())}
            />
            {amount !== "" && !(wellFormed && inRange) ? (
              <p className="text-xs text-destructive">Enter 0.01 to {bdt(max)}, at most 2 decimals.</p>
            ) : (
              <button type="button" className="w-fit text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={() => setAmount(max)}>
                Refund full amount
              </button>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`rm-${payment.id}`}>Paid back by</Label>
            <NativeSelect id={`rm-${payment.id}`} value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(METHODS).map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`rr-${payment.id}`}>Reason</Label>
          <Input id={`rr-${payment.id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Student left in the first week" maxLength={300} />
        </div>
      </div>
    </ConfirmDialog>
  );
}

function VoidButton({ studentId, payment }: { studentId: string; payment: StudentPayment }) {
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="ghost" className="text-red-700">
          <Ban /> Void
        </Button>
      }
      title="Void this payment?"
      description={
        <>
          Use this only for a payment recorded in error (wrong student, amount or method). The record is kept and marked voided, the invoice
          balance increases by <b>{bdt(payment.amount)}</b>, and the payment is excluded from collections
          {payment.trxId ? "; its transaction ID becomes available again" : ""}. Then record the correct payment.
        </>
      }
      confirmLabel="Void payment"
      destructive
      onConfirm={async () => {
        if (reason.trim().length < 3) {
          toast.error("Enter a reason for voiding this payment.");
          return false;
        }
        const r = await voidPayment({ studentId, paymentId: payment.id, reason });
        if (!r.ok) {
          toast.error(r.message);
          return false;
        }
        toast.success(r.message);
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`vr-${payment.id}`}>Reason</Label>
        <Input id={`vr-${payment.id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Entered on the wrong student" maxLength={300} />
      </div>
    </ConfirmDialog>
  );
}
