"use client";

import { friendly, messageOf, readable } from "@/lib/messages";
import { Activity, BellRing, CalendarClock, Cog, Inbox, Layers, ListPlus, MousePointerClick, Play } from "lucide-react";
import Link from "next/link";
import { JobProgressCard } from "@/components/jobs/job-progress-card";
import { summary, useJobs } from "@/components/jobs/jobs-provider";
import { JobStatusChip } from "@/components/jobs/job-status";
import { Skeleton } from "@/components/ui/skeleton";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { SortableTable, type ST_ColumnDef } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { dateTime } from "@/lib/format";
import type { ImportJob, Job, JobRun, QueueState } from "@/lib/types";

// The scheduled jobs, in the order they run in a day. `when` matches the @Cron lines
// in backend/src/scheduler/cron.service.ts (all Asia/Dhaka time).
const SCHEDULES = [
  { name: "apply-late-fees", label: "Late fees", when: "Every day, 01:00", what: "Marks invoices past their due date as overdue and adds the late fee." },
  { name: "fee-reminders", label: "Fee reminders", when: "Every day, 08:00", what: "Texts guardians 3 days before a due date, on it, and 7 days after. Each reminder once." },
  { name: "bills-due-soon", label: "Bills due soon", when: "Every day, 09:00", what: "Tells admins about approved bills due in the next 3 days." },
  { name: "recurring-expenses", label: "Recurring bills", when: "1st of the month, 00:30", what: "Adds this month's rent, internet and other recurring bills to Expenses." },
  { name: "payroll-draft", label: "Payroll draft", when: "1st of the month, 00:45", what: "Opens this month's payroll sheet for the admin to fill in and run." },
  { name: "generate-invoices", label: "Monthly invoices", when: "1st of the month, 06:00", what: "Creates this month's tuition invoice for every active student." },
  { name: "weekly-cleanup", label: "Weekly cleanup", when: "Sunday, 03:00", what: "Deletes report files older than 7 days and finished jobs older than 30 days." },
] as const;

const jobLabel = (name: string) => SCHEDULES.find((s) => s.name === name)?.label ?? name;

const runColumns: ST_ColumnDef<JobRun>[] = [
  { accessorKey: "startedAt", header: "Started", size: 160, meta: { priority: 1 }, Cell: ({ row }) => dateTime(row.original.startedAt) },
  { accessorKey: "name", header: "Job", size: 160, meta: { priority: 0 }, Cell: ({ row }) => jobLabel(row.original.name) },
  { accessorKey: "runKey", header: "Run key", size: 160, meta: { priority: 6 } },
  { accessorKey: "attempt", header: "Attempt", size: 90, meta: { priority: 5 } },
  {
    accessorKey: "status",
    header: "Status", size: 100, meta: { priority: 2 },
    Cell: ({ row }) => (
      <Badge variant={row.original.status === "failed" ? "destructive" : row.original.status === "done" ? "secondary" : "outline"}>
        {row.original.status}
      </Badge>
    ),
  },
  { accessorKey: "rowsAffected", header: "Rows", size: 80, meta: { priority: 4 } },
  {
    accessorKey: "error",
    header: "Problem", size: 260, meta: { priority: 3 },
    Cell: ({ row }) =>
      row.original.error ? readable(row.original.error, "This run failed. It is retried automatically up to 3 times.") : "",
  },
];

/**
 * Background work in one place: jobs people started (live through the job stream),
 * the queues behind them (admin), the cron schedule, and CSV imports.
 */
export function JobsView({ canRun }: { canRun: boolean }) {
  const [tab, setTab] = useState<"activity" | "queues" | "schedule">("activity");
  const tabs = [
    { id: "activity", label: "Activity", icon: Activity },
    ...(canRun ? [{ id: "queues", label: "Queues", icon: Layers }] : []),
    { id: "schedule", label: "Schedule & imports", icon: CalendarClock },
  ] as const;
  return (
    <>
      <HowItWorks />
      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map((t) => (
          <Button key={t.id} size="sm" role="tab" aria-selected={tab === t.id} variant={tab === t.id ? "default" : "outline"} onClick={() => setTab(t.id as typeof tab)}>
            <t.icon /> {t.label}
          </Button>
        ))}
      </div>
      {tab === "activity" ? <ActivityList /> : tab === "queues" ? <QueuesPanel /> : <ScheduleAndImports canRun={canRun} />}
    </>
  );
}

/** The path every background job takes, drawn once so the other tabs make sense. */
function HowItWorks() {
  const steps = [
    { icon: MousePointerClick, title: "Button or cron", text: "You click Run, or the scheduler fires (with a Redis lock so it fires once)." },
    { icon: ListPlus, title: "Job saved", text: "A jobs row is created and the page gets its id at once." },
    { icon: Layers, title: "Queue", text: "BullMQ holds it in Redis: waiting, or delayed until a set time." },
    { icon: Cog, title: "Worker", text: "Picks it up, updates progress (12 of 40), retries failures with backoff." },
    { icon: BellRing, title: "Done", text: "The bell and a toast tell you; download or retry failed items." },
  ];
  return (
    <Card size="sm">
      <CardContent>
        <ol className="grid gap-3 sm:grid-cols-5">
          {steps.map((s, i) => (
            <li key={s.title} className="relative flex gap-2 sm:flex-col">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <s.icon className="size-4" />
              </span>
              <div>
                <p className="text-sm font-medium">{i + 1}. {s.title}</p>
                <p className="text-xs text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "active", label: "Running" },
  { value: "done", label: "Done" },
  { value: "failed", label: "Failed" },
];

function ActivityList() {
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const url = `/api/jobs?limit=20${status ? `&status=${status}` : ""}`;
  const list = useCursorList<Job>(url);
  const { jobs } = useJobs();
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">Background jobs</CardTitle>
        <div className="flex gap-1">
          {STATUS_FILTERS.map((f) => (
            <Button key={f.value} size="sm" variant={status === f.value ? "secondary" : "ghost"} onClick={() => setStatus(f.value)}>
              {f.label}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {list.loading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full" />)
        ) : !list.items.length ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <Inbox className="size-7 text-muted-foreground" />
            <p className="font-medium">{status ? "No jobs with this status" : "No background jobs yet"}</p>
            <p className="text-sm text-muted-foreground">Payroll runs, report exports and reminder runs appear here with live progress.</p>
          </div>
        ) : (
          list.items.map((j0) => {
            const j = jobs[j0.id] ?? j0;
            return open === j.id ? (
              <div key={j.id} className="flex flex-col gap-1">
                <JobProgressCard jobId={j.id} initial={j} />
                <Button variant="ghost" size="sm" className="self-start" onClick={() => setOpen(null)}>Hide details</Button>
              </div>
            ) : (
              <button
                key={j.id}
                type="button"
                onClick={() => setOpen(j.id)}
                className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-left hover:bg-muted/50"
              >
                <JobStatusChip status={j.status} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{j.title}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{summary(j)}</span>
                <span className="w-36 text-xs text-muted-foreground">{dateTime(j.createdAt)}</span>
                {j.link && (
                  <Link href={j.link} className="text-xs text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                    Open
                  </Link>
                )}
              </button>
            );
          })
        )}
        {list.hasMore && (
          <Button variant="outline" className="self-center" onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore ? "Loading…" : "Load more"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

const QUEUE_INFO: Record<string, string> = {
  scheduled: "Cron jobs: invoices, late fees, reminder planning, recurring bills, cleanup",
  reminders: "One SMS per job · 30 a minute · monthly quota",
  email: "One payslip email per job · rate limited · 3 tries",
  work: "Heavy work: payroll calculation, CSV/PDF reports",
  imports: "Student CSV imports",
};
const STATE_TONE: Record<string, string> = {
  waiting: "bg-sky-50 text-sky-800",
  delayed: "bg-violet-50 text-violet-800",
  active: "bg-amber-50 text-amber-800",
  completed: "bg-emerald-50 text-emerald-800",
  failed: "bg-red-50 text-red-800",
  prioritized: "bg-sky-50 text-sky-800",
};

/** What is in Redis right now, refreshed every 2 s. */
function QueuesPanel() {
  const [queues, setQueues] = useState<QueueState[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    const poll = () =>
      fetch("/api/queues", { cache: "no-store" })
        .then(async (r) => {
          if (!r.ok) throw new Error(friendly(r.status, await messageOf(r)));
          if (!stopped) {
            setQueues((await r.json()) as QueueState[]);
            setError(null);
          }
        })
        .catch((e) => !stopped && setError((e as Error).message));
    void poll();
    const t = setInterval(poll, 2000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);

  if (error && !queues) return <p className="text-sm text-red-700">{error}</p>;
  if (!queues) return <Skeleton className="h-64 w-full" />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {queues.map((q) => (
        <Card key={q.name} size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers className="size-4" /> {q.name}
              {q.paused && <Badge variant="destructive">paused</Badge>}
            </CardTitle>
            <p className="text-xs text-muted-foreground">{QUEUE_INFO[q.name] ?? ""}</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(["waiting", "delayed", "active", "completed", "failed"] as const).map((k) => (
                <span key={k} className={`rounded px-2 py-0.5 text-xs tabular-nums ${STATE_TONE[k]}`}>
                  {k} {q.counts[k]}
                </span>
              ))}
            </div>
            {!q.jobs.length ? (
              <p className="text-xs text-muted-foreground">No pending or recent jobs.</p>
            ) : (
              <ul className="divide-y text-xs">
                {q.jobs.slice(0, 8).map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 ${STATE_TONE[j.state] ?? "bg-muted"}`}>{j.state}</span>
                    <span className="font-medium">{j.name}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{j.label}</span>
                    {j.attempts > 1 && <span className="text-muted-foreground">try {Math.min(j.attemptsMade + (j.state === "active" ? 1 : 0), j.attempts)}/{j.attempts}</span>}
                    <span className="text-muted-foreground">
                      {j.state === "delayed" ? `runs ${dateTime(new Date(j.runAt).toISOString())}` : dateTime(new Date(j.finishedOn ?? j.processedOn ?? j.addedAt).toISOString())}
                    </span>
                    {j.failedReason && <span className="w-full text-red-700">{j.failedReason}</span>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// Progress lives in PostgreSQL, so this tab just asks the API every 2 s.
function ScheduleAndImports({ canRun }: { canRun: boolean }) {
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
        <CardHeader><CardTitle className="text-base">Scheduler history</CardTitle></CardHeader>
        <CardContent>
          {runs === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <SortableTable columns={runColumns} data={runs} empty="No scheduled runs recorded yet." />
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
      else toast.info(`${schedule.label} has already run for this period`, { description: "Running it again would have no effect." });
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
