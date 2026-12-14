"use client";

import { Download, ExternalLink, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { dateTime } from "@/lib/format";
import type { Job, JobDetail } from "@/lib/types";
import { useJob, useJobs, summary } from "./jobs-provider";
import { JobStatusChip } from "./job-status";

/**
 * The one progress card: status chip, bar with "12 of 40 payslips", and when it ends a
 * download/view button or the error with "Retry failed items". Updates live through
 * the JobsProvider, so it keeps going if the user leaves and comes back.
 */
export function JobProgressCard({
  jobId,
  initial,
  viewLabel = "View",
  hideWhenDone = false,
  onRetried,
}: {
  jobId: string;
  initial?: Job | null;
  viewLabel?: string;
  hideWhenDone?: boolean;
  onRetried?: () => void;
}) {
  const live = useJob(jobId);
  const { track } = useJobs();
  const job = live ?? initial ?? null;
  const [retrying, setRetrying] = useState(false);

  if (!job) return <Card className="h-28 animate-pulse bg-muted/40" />;
  if (hideWhenDone && job.status === "done") return null;

  const pct = job.status === "done" ? 100 : job.progress;

  async function retry() {
    setRetrying(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/retry`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.message ?? "Could not retry");
      track(body as JobDetail);
      toast.info("Retrying the failed items");
      onRetried?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRetrying(false);
    }
  }

  return (
    <Card size="sm" aria-live="polite">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
          {job.title}
          <JobStatusChip status={job.status} />
        </CardTitle>
        <CardDescription>
          {job.status === "queued" && "Waiting in the queue…"}
          {job.status === "running" && summary(job)}
          {job.status === "done" && `${summary(job)} · finished ${job.finishedAt ? dateTime(job.finishedAt) : ""}`}
          {job.status === "failed" && summary(job)}
        </CardDescription>
        <CardAction className="flex gap-2">
          {job.status === "done" && job.resultFile && (
            <Button size="sm" nativeButton={false} render={<a href={`/api/jobs/${job.id}/download`} />}>
              <Download /> Download
            </Button>
          )}
          {job.status === "done" && job.link && (
            <Button size="sm" variant="outline" nativeButton={false} render={<Link href={job.link} />}>
              <ExternalLink /> {viewLabel}
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Progress value={pct} aria-label={`${job.title} progress`} />
        {job.status === "failed" && (
          <div className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
            <span>{job.error ?? "Something went wrong."}</span>
            <Button size="sm" variant="outline" disabled={retrying} onClick={retry}>
              <RotateCcw /> {job.failed > 0 ? "Retry failed items" : "Retry"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
