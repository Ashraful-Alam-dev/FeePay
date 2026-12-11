"use client";

import { friendly, messageOf, readable } from "@/lib/messages";
import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { SortableTable, type ST_ColumnDef } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { dateTime } from "@/lib/format";
import type { ImportJob, JobRun } from "@/lib/types";

// The scheduled jobs, in the order they run in a day. `when` matches the @Cron lines
// in backend/src/scheduler/cron.service.ts (all Asia/Dhaka time).
const SCHEDULES = [
  { name: "apply-late-fees", label: "Late fees", when: "Every day, 01:00", what: "Marks invoices past their due date as overdue and adds the late fee." },
  { name: "generate-invoices", label: "Monthly invoices", when: "1st of the month, 06:00", what: "Creates this month's tuition invoice for every active student." },
  { name: "send-reminders", label: "Overdue reminders", when: "Every day, 09:00", what: "Texts guardians of students with an overdue fee." },
  { name: "due-soon-reminders", label: "Due-soon reminders", when: "Every day, 10:00", what: "Texts guardians 3 days before an unpaid fee is due." },
] as const;

const jobLabel = (name: string) => SCHEDULES.find((s) => s.name === name)?.label ?? name;

const runColumns: ST_ColumnDef<JobRun>[] = [
  { accessorKey: "startedAt", header: "Started", Cell: ({ row }) => dateTime(row.original.startedAt) },
  { accessorKey: "name", header: "Job", Cell: ({ row }) => jobLabel(row.original.name) },
  { accessorKey: "runKey", header: "Run key" },
  { accessorKey: "attempt", header: "Attempt" },
  {
    accessorKey: "status",
    header: "Status",
    Cell: ({ row }) => (
      <Badge variant={row.original.status === "failed" ? "destructive" : row.original.status === "done" ? "secondary" : "outline"}>
        {row.original.status}
      </Badge>
    ),
  },
  { accessorKey: "rowsAffected", header: "Rows" },
  {
    accessorKey: "error",
    header: "Problem",
    Cell: ({ row }) =>
      row.original.error ? readable(row.original.error, "This run failed. It is retried automatically up to 3 times.") : "",
  },
];

// Progress lives in PostgreSQL, so this page just asks the API every 2 s. Polling
// instead of websockets keeps it simple, and jobs only take seconds.
export function JobsView({ canRun }: { canRun: boolean }) {
  const [imports, setImports] = useState<ImportJob[] | null>(null);
  const [runs, setRuns] = useState<JobRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    async function poll() {
      try {
        const [i, r] = await Promise.all([fetch("/api/imports"), fetch("/api/job-runs")]);
        if (i.status === 401 || r.status === 401) {
          // A route handler, not a page: it needs a full navigation to receive the refresh cookie.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = `/api/auth/renew?next=/jobs`;
          return;
        }
        if (!i.ok || !r.ok) throw new Error(friendly(i.ok ? r.status : i.status));
        if (stopped) return;
        setImports(await i.json());
        setRuns(await r.json());
        setError(null);
      } catch (e) {
        // Keep showing the last data; retry on the next tick (every 2 s).
        if (!stopped) setError(e instanceof TypeError ? friendly(null) : (e as Error).message);
      }
    }
    void poll();
    const timer = setInterval(poll, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <>
      {error && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">{error} Retrying automatically…</p>}
      <Card>
        <CardHeader><CardTitle className="text-base">Schedules</CardTitle></CardHeader>
        <CardContent className="flex flex-col divide-y">
          {SCHEDULES.map((s) => (
            <ScheduleRow key={s.name} schedule={s} last={runs?.find((r) => r.name === s.name)} canRun={canRun} />
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">CSV imports</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          {imports === null && <p className="text-sm text-muted-foreground">Loading…</p>}
          {imports?.length === 0 && <p className="text-sm text-muted-foreground">No imports yet.</p>}
          {imports?.map((job) => <ImportRow key={job.id} job={job} />)}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Scheduler runs (one row per attempt)</CardTitle></CardHeader>
        <CardContent>
          {runs === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <SortableTable columns={runColumns} data={runs} empty="No scheduled runs yet." />
          )}
        </CardContent>
      </Card>
    </>
  );
}

function ScheduleRow({ schedule, last, canRun }: { schedule: (typeof SCHEDULES)[number]; last?: JobRun; canRun: boolean }) {
  const [busy, setBusy] = useState(false);

  async function runNow() {
    setBusy(true);
    try {
      const res = await fetch(`/api/job-runs/${schedule.name}/run`, { method: "POST" });
      if (!res.ok) {
        toast.error(friendly(res.status, await messageOf(res)));
        return;
      }
      const { added } = (await res.json()) as { added: boolean };
      if (added) toast.success(`${schedule.label} started`, { description: "It appears under Scheduler runs in a few seconds." });
      else toast.info(`${schedule.label} already ran for this period`, { description: "Running it again would change nothing." });
    } catch {
      toast.error(friendly(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{schedule.label}</p>
        <p className="text-sm text-muted-foreground">{schedule.what}</p>
      </div>
      <span className="text-sm text-muted-foreground">{schedule.when}</span>
      <span className="w-48 text-sm">
        {last ? (
          <>
            <Badge variant={last.status === "failed" ? "destructive" : last.status === "done" ? "secondary" : "outline"}>{last.status}</Badge>{" "}
            <span className="text-muted-foreground">{dateTime(last.startedAt)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">Not run yet</span>
        )}
      </span>
      {canRun && (
        <Button size="sm" variant="outline" onClick={runNow} disabled={busy}>
          <Play className="size-3.5" /> {busy ? "Starting…" : "Run now"}
        </Button>
      )}
    </div>
  );
}

function ImportRow({ job }: { job: ImportJob }) {
  const total = job.totalRows ?? null;
  const percent = job.status === "done" ? 100 : total ? Math.round((job.processedRows / total) * 100) : null;
  return (
    <div className="rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge variant={job.status === "failed" ? "destructive" : job.status === "done" ? "secondary" : "outline"}>
          {job.status}
        </Badge>
        <span>{dateTime(job.createdAt)}</span>
        <span className="text-muted-foreground">
          {job.processedRows} rows processed · {job.failedRows} rejected
        </span>
      </div>
      <Progress className="mt-2" value={percent ?? (job.status === "processing" ? 50 : 0)} />
      {job.error && <p className="mt-2 text-sm text-destructive">{readable(job.error, "The import could not be finished. Please upload the file again.")}</p>}
      {job.errors.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">Rejected rows ({job.errors.length}{job.failedRows > job.errors.length ? ` of ${job.failedRows}` : ""})</summary>
          <ul className="mt-1 list-disc pl-5">
            {job.errors.map((e) => (
              <li key={e.line}>line {e.line} ({e.studentCode || "no code"}): {e.error}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
