"use client";

import { friendly, readable } from "@/lib/messages";
import { useEffect, useState } from "react";
import { SortableTable, type ST_ColumnDef } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { dateTime } from "@/lib/format";
import type { ImportJob, JobRun } from "@/lib/types";

const runColumns: ST_ColumnDef<JobRun>[] = [
  { accessorKey: "startedAt", header: "Started", Cell: ({ row }) => dateTime(row.original.startedAt) },
  { accessorKey: "name", header: "Job" },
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
export function JobsView() {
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
