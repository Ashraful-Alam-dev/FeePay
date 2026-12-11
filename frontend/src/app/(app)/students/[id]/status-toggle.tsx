"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { setStudentStatus } from "./actions";

/** Admin only: switch a student between active and inactive, confirmed in a dialog. */
export function StatusToggle({ studentId, name, status }: { studentId: string; name: string; status: "active" | "inactive" }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const next = status === "active" ? "inactive" : "active";

  function confirm() {
    startTransition(async () => {
      const r = await setStudentStatus(studentId, next);
      if (r.ok) {
        setOpen(false);
        toast.success(r.message);
      } else {
        toast.error(r.message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant={next === "inactive" ? "outline" : "default"} />}>
        {next === "inactive" ? "Make inactive" : "Make active"}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{next === "inactive" ? `Make ${name} inactive?` : `Make ${name} active again?`}</DialogTitle>
          <DialogDescription>
            {next === "inactive"
              ? "They will get no new monthly invoices. Their history stays, and open invoices can still be paid."
              : "They will get the monthly tuition invoice again from the next run."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button variant={next === "inactive" ? "destructive" : "default"} disabled={pending} onClick={confirm}>
            {pending ? "Saving…" : next === "inactive" ? "Make inactive" : "Make active"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
