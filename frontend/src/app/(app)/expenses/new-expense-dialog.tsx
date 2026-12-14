"use client";

import { FileText, ImageIcon, Paperclip, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { send } from "@/hooks/use-cursor-list";
import { EXPENSE_CATEGORIES, type ExpenseDetail } from "@/lib/types";

const MAX_FILES = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

export const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * New expense or bill: the fields plus up to 5 receipts (PDF or image, 5 MB each),
 * checked here first so the user sees the problem before uploading. The API checks again.
 */
export function NewExpenseDialog({ onCreated, isAdmin }: { onCreated: (e: ExpenseDetail) => void; isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (!TYPES.includes(f.type)) {
        toast.error(`${f.name}: unsupported file type. Use PDF, PNG, JPG or WEBP.`);
        continue;
      }
      if (f.size > MAX_BYTES) {
        toast.error(`${f.name} exceeds the 5 MB limit`);
        continue;
      }
      if (next.length >= MAX_FILES) {
        toast.error(`You can attach up to ${MAX_FILES} files`);
        break;
      }
      next.push(f);
    }
    setFiles(next);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    const amount = String(form.get("amount") ?? "").trim();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount)) {
      setError('Enter an amount like "1500" or "1500.50"');
      return;
    }
    form.delete("files");
    for (const f of files) form.append("files", f);
    setBusy(true);
    try {
      const created = await send<ExpenseDetail>("/api/expenses", { method: "POST", body: form });
      toast.success(isAdmin ? "Expense added. Approve it when ready." : "Expense submitted for approval.");
      onCreated(created);
      setOpen(false);
      setFiles([]);
      formRef.current?.reset();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger render={<Button />}>
        <Plus /> New expense
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New expense or bill</DialogTitle>
          <DialogDescription>It starts as pending; an admin approves it, then marks it paid.</DialogDescription>
        </DialogHeader>
        <form ref={formRef} onSubmit={submit} className="grid gap-4" id="new-expense">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="category">Category</Label>
              <NativeSelect id="category" name="category" defaultValue="electricity" className="w-full">
                {EXPENSE_CATEGORIES.map((c) => (
                  <NativeSelectOption key={c.value} value={c.value}>{c.label}</NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor">Vendor</Label>
              <Input id="vendor" name="vendor" placeholder="e.g. DESCO" required minLength={2} maxLength={120} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="amount">Amount (BDT)</Label>
              <Input id="amount" name="amount" inputMode="decimal" placeholder="4200.50" required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dueDate">Due date</Label>
              <Input id="dueDate" name="dueDate" type="date" required />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="note">Note (optional)</Label>
            <Textarea id="note" name="note" rows={2} maxLength={1000} placeholder="Meter no., month, anything useful" />
          </div>
          <div className="grid gap-2">
            <Label>Receipts (up to 5, PDF or image, 5 MB each)</Label>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                addFiles(e.dataTransfer.files);
              }}
              className="flex flex-col items-center gap-1 rounded-lg border border-dashed p-4 text-sm text-muted-foreground transition hover:bg-muted/50"
            >
              <Paperclip className="size-5" />
              Drop files here or click to choose
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={TYPES.join(",")}
              className="hidden"
              onChange={(e) => addFiles(e.target.files)}
              aria-label="Receipts"
            />
            {files.length > 0 && (
              <ul className="grid gap-1.5">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
                    {f.type === "application/pdf" ? <FileText className="size-4 text-red-600" /> : <ImageIcon className="size-4 text-sky-600" />}
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{f.name}</span>
                    <span className="text-xs text-muted-foreground">{kb(f.size)}</span>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />} disabled={busy}>Cancel</DialogClose>
          <Button type="submit" form="new-expense" disabled={busy}>
            {busy ? (files.length ? "Uploading…" : "Saving…") : "Submit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
