"use client";

import { Check, CircleDollarSign, Download, FileText, ImageIcon, Paperclip, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { StatusBadge } from "@/components/jobs/job-status";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { send } from "@/hooks/use-cursor-list";
import { bdt, dateTime } from "@/lib/format";
import { categoryLabel, type ExpenseDetail } from "@/lib/types";
import { kb } from "./new-expense-dialog";

/**
 * One expense: details, receipts, history and the admin's next step
 * (approve or reject → mark paid). Every change is confirmed first.
 */
export function ExpenseSheet({
  id,
  isAdmin,
  onClose,
  onChanged,
}: {
  id: string | null;
  isAdmin: boolean;
  onClose: () => void;
  onChanged: (e: ExpenseDetail) => void;
}) {
  const [e, setE] = useState<ExpenseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("bank");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setE(null);
    setError(null);
    if (!id) return;
    send<ExpenseDetail>(`/api/expenses/${id}`).then(setE, (err: Error) => setError(err.message));
  }, [id]);

  async function act(path: string, body: unknown, done: string, method: "POST" | "DELETE" = "POST") {
    try {
      const updated = await send<ExpenseDetail>(`/api/expenses/${id}${path}`, { method, json: body });
      setE(updated);
      onChanged(updated);
      toast.success(done);
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  }

  async function upload(list: FileList | null) {
    if (!list?.length || !id) return;
    const form = new FormData();
    for (const f of Array.from(list)) form.append("files", f);
    try {
      const updated = await send<ExpenseDetail>(`/api/expenses/${id}/files`, { method: "POST", body: form });
      setE(updated);
      onChanged(updated);
      toast.success("Receipts uploaded");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const canAddFiles = e && !e.deletedAt && e.files.length < 5 && (isAdmin || e.status === "pending");

  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            {e ? `${categoryLabel(e.category)} · ${e.vendor}` : "Expense"}
            {e && <StatusBadge status={e.deletedAt ? "skipped" : e.status} label={e.deletedAt ? "Deleted" : undefined} />}
          </SheetTitle>
          <SheetDescription>{e ? `Due ${e.dueDate}${e.recurringBillId ? " · monthly bill" : ""}` : " "}</SheetDescription>
        </SheetHeader>

        {error && <p className="px-4 text-sm text-destructive">{error}</p>}
        {!e && !error && (
          <div className="grid gap-3 px-4">
            <Skeleton className="h-10 w-40" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}

        {e && (
          <div className="grid gap-5 px-4 pb-6">
            <div>
              <p className="text-3xl font-semibold tabular-nums">{bdt(e.amount)}</p>
              {e.note && <p className="mt-1 text-sm text-muted-foreground">{e.note}</p>}
            </div>

            <section className="grid gap-2">
              <h3 className="flex items-center justify-between text-sm font-medium">
                Receipts ({e.files.length}/5)
                {canAddFiles && (
                  <>
                    <Button size="xs" variant="outline" onClick={() => fileRef.current?.click()}>
                      <Paperclip /> Add
                    </Button>
                    <input
                      ref={fileRef}
                      type="file"
                      multiple
                      hidden
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      onChange={(ev) => upload(ev.target.files)}
                    />
                  </>
                )}
              </h3>
              {e.files.length === 0 ? (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No receipt on file.</p>
              ) : (
                <ul className="grid gap-1.5">
                  {e.files.map((f) => (
                    <li key={f.id}>
                      <a
                        href={`/api/expenses/${e.id}/files/${f.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm hover:bg-muted/50"
                      >
                        {f.mime === "application/pdf" ? <FileText className="size-4 text-red-600" /> : <ImageIcon className="size-4 text-sky-600" />}
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span className="text-xs text-muted-foreground">{kb(f.size)}</span>
                        <Download className="size-3.5 text-muted-foreground" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="grid gap-1.5 text-sm">
              <h3 className="font-medium">History</h3>
              <ol className="grid gap-2 border-l pl-4">
                <Step done label={`Submitted by ${e.submittedByName}`} when={e.createdAt} />
                {e.status === "rejected" && (
                  <Step done tone="bad" label={`Rejected by ${e.approvedByName}: ${e.rejectReason}`} when={e.approvedAt} />
                )}
                {(e.status === "approved" || e.status === "paid") && (
                  <Step done label={`Approved by ${e.approvedByName ?? "Admin"}`} when={e.approvedAt} />
                )}
                {e.status === "paid" && <Step done label={`Paid (${e.paidMethod})`} when={e.paidAt} />}
                {e.status === "pending" && <Step label="Awaiting administrator approval" />}
                {e.status === "approved" && <Step label="Waiting to be paid" />}
                {e.deletedAt && <Step done tone="bad" label="Deleted (kept in the records)" when={e.deletedAt} />}
              </ol>
            </section>

            {isAdmin && !e.deletedAt && (
              <section className="grid gap-2">
                {e.status === "pending" && (
                  <div className="grid grid-cols-2 gap-2">
                    <ConfirmDialog
                      trigger={<Button><Check /> Approve</Button>}
                      title={`Approve ${bdt(e.amount)} to ${e.vendor}?`}
                      description="The expense will be marked payable. Record the payment once it is made."
                      confirmLabel="Approve"
                      onConfirm={() => act("/approve", {}, "Expense approved")}
                    />
                    <ConfirmDialog
                      trigger={<Button variant="outline"><X /> Reject</Button>}
                      title="Reject this expense?"
                      description="The person who submitted it sees your reason."
                      confirmLabel="Reject"
                      destructive
                      onConfirm={async () => {
                        if (reason.trim().length < 3) {
                          toast.error("Please enter a reason.");
                          return false;
                        }
                        return act("/reject", { reason }, "Expense rejected");
                      }}
                    >
                      <Textarea value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="Reason (required)" rows={2} />
                    </ConfirmDialog>
                  </div>
                )}
                {e.status === "approved" && (
                  <ConfirmDialog
                    trigger={<Button><CircleDollarSign /> Mark as paid</Button>}
                    title={`Mark ${bdt(e.amount)} to ${e.vendor} as paid?`}
                    description="This records the money as spent. It can't be undone from here."
                    confirmLabel="Mark paid"
                    onConfirm={() => act("/pay", { method }, "Marked as paid")}
                  >
                    <div className="grid gap-2">
                      <Label htmlFor="pay-method">Paid by</Label>
                      <NativeSelect id="pay-method" value={method} onChange={(ev) => setMethod(ev.target.value)} className="w-full">
                        <NativeSelectOption value="bank">Bank</NativeSelectOption>
                        <NativeSelectOption value="cash">Cash</NativeSelectOption>
                        <NativeSelectOption value="bkash">bKash</NativeSelectOption>
                        <NativeSelectOption value="nagad">Nagad</NativeSelectOption>
                      </NativeSelect>
                    </div>
                  </ConfirmDialog>
                )}
                {e.status !== "paid" && (
                  <ConfirmDialog
                    trigger={<Button variant="ghost" className="text-destructive"><Trash2 /> Delete</Button>}
                    title="Delete this expense?"
                    description="It is hidden from lists but kept in the records, and can be restored."
                    confirmLabel="Delete"
                    destructive
                    onConfirm={() => act("", undefined, "Expense deleted", "DELETE")}
                  />
                )}
              </section>
            )}
            {isAdmin && e.deletedAt && (
              <Button variant="outline" onClick={() => act("/restore", {}, "Expense restored")}>
                <RotateCcw /> Restore
              </Button>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Step({ label, when, done, tone }: { label: string; when?: string | null; done?: boolean; tone?: "bad" }) {
  return (
    <li className="relative">
      <span
        className={`absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-background ${
          tone === "bad" ? "bg-red-500" : done ? "bg-emerald-500" : "bg-slate-300"
        }`}
      />
      <p className={done ? "" : "text-muted-foreground"}>{label}</p>
      {when && <p className="text-xs text-muted-foreground">{dateTime(when)}</p>}
    </li>
  );
}
