"use client";

import { BellRing, CheckCircle2, Clock, MessageSquareText, Play, XCircle } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { JobProgressCard } from "@/components/jobs/job-progress-card";
import { useActiveJob, useJob, useJobs } from "@/components/jobs/jobs-provider";
import { StatusBadge } from "@/components/jobs/job-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { send, useCursorList } from "@/hooks/use-cursor-list";
import { bdt, dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { REMINDER_KINDS, type FeeReminder, type Job, type ReminderStats } from "@/lib/types";

const STATUS_TABS = [
  { value: "", label: "All" },
  { value: "queued", label: "Queued" },
  { value: "sent", label: "Sent" },
  { value: "failed", label: "Failed" },
  { value: "skipped", label: "Skipped" },
];

const KIND_TONE: Record<string, string> = {
  before_3: "bg-sky-50 text-sky-800",
  due_day: "bg-amber-50 text-amber-800",
  after_7: "bg-red-50 text-red-800",
  manual: "bg-violet-50 text-violet-800",
};

/**
 * The reminder outbox: every SMS reminder with its status. The daily run (08:00) puts
 * one row per reminder here and one job per row in the queue; the worker sends them at
 * most 30 a minute with 3 tries each, so rows move from Queued to Sent (or Failed).
 */
export function RemindersView() {
  const params = useSearchParams();
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [stats, setStats] = useState<ReminderStats | null>(null);
  const [runId, setRunId] = useState<string | null>(params.get("job"));
  const { track } = useJobs();
  const active = useActiveJob("reminders.daily");

  const url = useMemo(() => {
    const q = new URLSearchParams({ limit: "25" });
    if (status) q.set("status", status);
    if (kind) q.set("kind", kind);
    return `/api/reminders?${q}`;
  }, [status, kind]);
  const list = useCursorList<FeeReminder>(url);

  const loadStats = useCallback(() => send<ReminderStats>("/api/reminders/stats").then(setStats, () => undefined), []);
  useEffect(() => void loadStats(), [loadStats]);
  useEffect(() => {
    if (!runId && stats?.latestRun) setRunId(stats.latestRun.id);
  }, [runId, stats]);

  // As the run sends reminders, refresh the rows and counters (live via the job stream).
  const run = useJob(runId);
  const { reload } = list;
  useEffect(() => {
    if (!run) return;
    void reload();
    void loadStats();
  }, [run?.processed, run?.failed, run?.status, reload, loadStats]); // eslint-disable-line react-hooks/exhaustive-deps

  async function runNow() {
    try {
      const r = await send<{ job: Job; queued: number }>("/api/reminders/run", { method: "POST" });
      track(r.job);
      setRunId(r.job.id);
      toast.success(r.queued ? `${r.queued} reminders queued` : "No new reminders are due today", {
        description: r.queued ? "They go out at up to 30 a minute. Watch them below." : "Every reminder due today is already in the outbox.",
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const s = stats?.byStatus ?? {};
  const quotaPct = stats ? Math.min(100, Math.round((stats.quota.used / stats.quota.limit) * 100)) : 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Fee reminders</h1>
          <p className="text-sm text-muted-foreground">
            Automated SMS notices to guardians in your batch: 3 days before, on, and 7 days after each due date. Sent daily at 08:00.
          </p>
        </div>
        <Button onClick={runNow} disabled={!!active}>
          <Play /> {active ? "Running…" : "Run today's reminders"}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={CheckCircle2} tone="bg-emerald-100 text-emerald-700" label="Sent today" value={s.sent?.today} sub={`${s.sent?.month ?? 0} this month`} loading={!stats} />
        <Stat icon={Clock} tone="bg-slate-100 text-slate-700" label="In the queue" value={(s.queued?.month ?? 0)} sub="waiting to be sent" loading={!stats} />
        <Stat icon={XCircle} tone="bg-red-100 text-red-700" label="Failed" value={s.failed?.month} sub="this month, after 3 tries" loading={!stats} />
        <Card size="sm">
          <CardContent className="flex flex-col gap-2">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><MessageSquareText className="size-3.5" /> SMS this month</p>
            {stats ? (
              <>
                <p className="text-lg font-semibold tabular-nums">
                  {stats.quota.used} <span className="text-sm font-normal text-muted-foreground">of {stats.quota.limit}</span>
                </p>
                <Progress value={quotaPct} aria-label="Monthly SMS quota used" />
                <p className="text-xs text-muted-foreground">Reminders beyond the monthly quota are deferred to next month.</p>
              </>
            ) : (
              <Skeleton className="h-12 w-full" />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Only once loaded: a run started by someone else is not visible to staff. */}
      {runId && run && <JobProgressCard jobId={runId} />}

      <Card size="sm">
        <CardContent className="@container/list flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label="Status" className="flex rounded-lg bg-muted p-0.5">
              {STATUS_TABS.map((t) => (
                <button
                  key={t.value}
                  role="tab"
                  aria-selected={status === t.value}
                  onClick={() => setStatus(t.value)}
                  className={cn("rounded-md px-2.5 py-1 text-sm transition", status === t.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <NativeSelect size="sm" aria-label="Reminder type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <NativeSelectOption value="">Every type</NativeSelectOption>
              {REMINDER_KINDS.map((k) => <NativeSelectOption key={k.value} value={k.value}>{k.label}</NativeSelectOption>)}
            </NativeSelect>
          </div>

          {list.error && <p className="text-sm text-destructive">{list.error}</p>}

          <div className="hidden @3xl/list:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Queued</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead className="hidden @5xl/list:table-cell">To</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden @6xl/list:table-cell">Message</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.loading &&
                  Array.from({ length: 6 }, (_, i) => (
                    <TableRow key={i}>
                      {[90, 120, 90, 80, 70, 60, 220].map((w, j) => (
                        <TableCell key={j} className={j === 2 ? "hidden @5xl/list:table-cell" : j === 6 ? "hidden @6xl/list:table-cell" : undefined}><Skeleton className="h-4" style={{ width: w }} /></TableCell>
                      ))}
                    </TableRow>
                  ))}
                {!list.loading &&
                  list.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-muted-foreground">{dateTime(r.createdAt)}</TableCell>
                      <TableCell>
                        <span className="font-medium">{r.studentName}</span>
                        <span className="ml-1.5 text-xs text-muted-foreground">{r.studentCode}</span>
                      </TableCell>
                      <TableCell className="hidden tabular-nums @5xl/list:table-cell">{r.to}</TableCell>
                      <TableCell>
                        <span className={cn("rounded-md px-1.5 py-0.5 text-xs", KIND_TONE[r.kind])}>
                          {REMINDER_KINDS.find((k) => k.value === r.kind)?.label}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{bdt(r.amount)}</TableCell>
                      <TableCell><ReminderStatusCell r={r} /></TableCell>
                      <TableCell className="hidden max-w-xs truncate text-muted-foreground @6xl/list:table-cell" title={r.message}>{r.message}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>

          <ul className="grid gap-2 @3xl/list:hidden">
            {list.loading && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 w-full" />)}
            {!list.loading &&
              list.items.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 rounded-lg border p-3">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{r.studentName}</span>
                    <ReminderStatusCell r={r} />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {REMINDER_KINDS.find((k) => k.value === r.kind)?.label} · {bdt(r.amount)} · {r.to}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{r.message}</span>
                </li>
              ))}
          </ul>

          {!list.loading && list.items.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <BellRing className="size-8 text-muted-foreground" />
              <p className="font-medium">{status || kind ? "No reminders match" : "No reminders yet"}</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {status || kind
                  ? "Try another status or type."
                  : "Reminders are generated by the daily 08:00 run. Select “Run today's reminders” to generate them now for your batch."}
              </p>
            </div>
          )}

          {list.hasMore && (
            <Button variant="outline" className="self-center" disabled={list.loadingMore} onClick={list.loadMore}>
              {list.loadingMore ? "Loading…" : "Load more"}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ReminderStatusCell({ r }: { r: FeeReminder }) {
  const badge = <StatusBadge status={r.status} label={r.status === "failed" ? `Failed (${r.attempts} tries)` : r.status === "queued" && r.attempts > 0 ? `Retrying (${r.attempts})` : undefined} />;
  if (!r.error) return badge;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-help" />}>{badge}</TooltipTrigger>
      <TooltipContent>{r.error}</TooltipContent>
    </Tooltip>
  );
}

function Stat({ icon: Icon, tone, label, value, sub, loading }: { icon: typeof Clock; tone: string; label: string; value?: number; sub: string; loading: boolean }) {
  return (
    <Card size="sm">
      <CardContent className="flex items-start gap-3">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone)}><Icon className="size-4" /></span>
        <div>
          <p className="text-xs text-muted-foreground">{label}</p>
          {loading ? <Skeleton className="mt-1 h-6 w-10" /> : <p className="text-lg font-semibold tabular-nums">{value ?? 0}</p>}
          <p className="text-xs text-muted-foreground">{sub}</p>
        </div>
      </CardContent>
    </Card>
  );
}
