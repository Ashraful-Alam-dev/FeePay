"use client";

import { Bell, Radio } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { summary, useJobs } from "./jobs-provider";
import { JobStatusChip } from "./job-status";

/**
 * The bell in the header: jobs still running (with their progress) on top, then the
 * latest notifications (finished jobs, bills due soon). Lets the user leave a page
 * while a payroll or report runs and come back to it from anywhere.
 */
export function NotificationBell() {
  const { jobs, notifications, unread, live, markRead } = useJobs();
  const running = Object.values(jobs)
    .filter((j) => j.status === "queued" || j.status === "running")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const badge = running.length + unread;

  return (
    <Popover onOpenChange={(open) => open && unread > 0 && void markRead()}>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${badge ? ` (${badge} new)` : ""}`} />
        }
      >
        <Bell />
        {badge > 0 && (
          <span
            className={cn(
              "absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white",
              running.length ? "bg-sky-600" : "bg-red-600",
            )}
          >
            {badge}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,22rem)] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">Activity</span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground" title={live ? "Live updates" : "Checking every 2 seconds"}>
            <Radio className={cn("size-3", live ? "text-emerald-600" : "text-amber-600")} />
            {live ? "Live" : "Polling"}
          </span>
        </div>
        <div className="max-h-[70vh] overflow-y-auto">
          {running.length > 0 && (
            <ul className="divide-y border-b">
              {running.map((j) => (
                <li key={j.id} className="flex flex-col gap-1.5 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={j.link ?? `/jobs?job=${j.id}`} className="truncate text-sm font-medium hover:underline">
                      {j.title}
                    </Link>
                    <JobStatusChip status={j.status} />
                  </div>
                  <Progress value={j.progress} aria-label={`${j.title} progress`} />
                  <span className="text-xs text-muted-foreground">{summary(j)}</span>
                </li>
              ))}
            </ul>
          )}
          {notifications.length === 0 && running.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              Nothing yet. Long tasks like payroll and reports show up here while they run.
            </p>
          ) : (
            <ul className="divide-y">
              {notifications.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.link ?? "/jobs"}
                    className={cn("block px-3 py-2.5 hover:bg-muted/60", !n.readAt && "bg-sky-50/60")}
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className={cn(
                          "mt-1.5 size-2 shrink-0 rounded-full",
                          n.kind === "job.failed" ? "bg-red-500" : n.kind.startsWith("bill") ? "bg-amber-500" : "bg-emerald-500",
                        )}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{n.title}</p>
                        {n.body && <p className="line-clamp-2 text-xs text-muted-foreground">{n.body}</p>}
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{dateTime(n.createdAt)}</p>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="border-t px-3 py-2 text-right">
          <Link href="/jobs" className="text-xs font-medium text-primary hover:underline">
            All jobs and queues →
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
