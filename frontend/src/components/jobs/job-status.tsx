import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { JobStatus } from "@/lib/types";

const STYLE: Record<JobStatus, { label: string; className: string; Icon: typeof Clock }> = {
  queued: { label: "Queued", className: "bg-slate-100 text-slate-700", Icon: Clock },
  running: { label: "Running", className: "bg-sky-100 text-sky-800", Icon: Loader2 },
  done: { label: "Done", className: "bg-emerald-100 text-emerald-800", Icon: CheckCircle2 },
  failed: { label: "Failed", className: "bg-red-100 text-red-800", Icon: XCircle },
};

/** The status chip used on every progress card, the bell and the queue page. */
export function JobStatusChip({ status, className }: { status: JobStatus; className?: string }) {
  const s = STYLE[status];
  return (
    <Badge variant="outline" className={cn("border-transparent", s.className, className)}>
      <s.Icon className={cn(status === "running" && "animate-spin")} />
      {s.label}
    </Badge>
  );
}

const ITEM: Record<string, { label: string; className: string }> = {
  pending: { label: "Pending", className: "bg-slate-100 text-slate-700" },
  done: { label: "Done", className: "bg-emerald-100 text-emerald-800" },
  failed: { label: "Failed", className: "bg-red-100 text-red-800" },
  queued: { label: "Queued", className: "bg-slate-100 text-slate-700" },
  sent: { label: "Sent", className: "bg-emerald-100 text-emerald-800" },
  generated: { label: "Generated", className: "bg-sky-100 text-sky-800" },
  emailed: { label: "Emailed", className: "bg-emerald-100 text-emerald-800" },
  calculated: { label: "Calculated", className: "bg-slate-100 text-slate-700" },
  approved: { label: "Approved", className: "bg-sky-100 text-sky-800" },
  rejected: { label: "Rejected", className: "bg-red-100 text-red-800" },
  paid: { label: "Paid", className: "bg-emerald-100 text-emerald-800" },
  scheduled: { label: "Scheduled", className: "bg-amber-100 text-amber-800" },
  draft: { label: "Draft", className: "bg-slate-100 text-slate-700" },
  calculating: { label: "Calculating", className: "bg-sky-100 text-sky-800" },
  review: { label: "Ready to review", className: "bg-amber-100 text-amber-800" },
  sending: { label: "Sending", className: "bg-sky-100 text-sky-800" },
  completed: { label: "Completed", className: "bg-emerald-100 text-emerald-800" },
  skipped: { label: "Skipped", className: "bg-slate-100 text-slate-500" },
};

/** Inline per-row badge: Pending / Generated / Emailed / Failed, Approved / Paid... */
export function StatusBadge({ status, label, className }: { status: string; label?: string; className?: string }) {
  const s = ITEM[status] ?? { label: status, className: "bg-slate-100 text-slate-700" };
  return (
    <Badge variant="outline" className={cn("border-transparent", s.className, className)}>
      {label ?? s.label}
    </Badge>
  );
}
