"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { AppNotification, CursorPage, Job } from "@/lib/types";

/**
 * Live job state for the whole app (the bell, every progress card). One SSE stream
 * (/api/jobs/events) pushes job and notification changes; if it drops, we poll every
 * 2 s instead and try the stream again after 30 s. Leaving a page never loses a job:
 * the bell keeps showing it.
 */
interface JobsState {
  jobs: Record<string, Job>;
  notifications: AppNotification[];
  unread: number;
  live: boolean; // true = SSE connected, false = polling
  track: (job: Job) => void;
  refresh: (id: string) => Promise<Job | null>;
  markRead: () => Promise<void>;
}

const Ctx = createContext<JobsState | null>(null);

export function useJobs(): JobsState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useJobs needs <JobsProvider>");
  return v;
}

/** The job, kept live. */
export function useJob(id: string | null | undefined): Job | null {
  const { jobs, refresh } = useJobs();
  useEffect(() => {
    if (id && !jobs[id]) void refresh(id);
  }, [id, jobs, refresh]);
  return id ? (jobs[id] ?? null) : null;
}

/** A queued or running job of this type (prefix), to disable its trigger button. */
export function useActiveJob(typePrefix: string, key?: string): Job | null {
  const { jobs } = useJobs();
  return (
    Object.values(jobs).find(
      (j) =>
        j.type.startsWith(typePrefix) &&
        (j.status === "queued" || j.status === "running") &&
        (key === undefined || j.params?.key === key),
    ) ?? null
  );
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export function JobsProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [live, setLive] = useState(false);
  const seen = useRef(new Map<string, Job["status"]>());

  const upsert = useCallback((list: Job[]) => {
    setJobs((prev) => {
      const next = { ...prev };
      for (const j of list) {
        const before = seen.current.get(j.id);
        // A toast once, when a job we watched running ends.
        if (before && before !== j.status && (before === "queued" || before === "running")) {
          if (j.status === "done") toast.success(`${j.title} is ready`, { description: summary(j) });
          if (j.status === "failed") toast.error(`${j.title} failed`, { description: j.error ?? undefined });
        }
        seen.current.set(j.id, j.status);
        next[j.id] = j;
      }
      return next;
    });
  }, []);

  const loadNotifications = useCallback(async () => {
    const n = await getJson<{ items: AppNotification[]; unread: number }>("/api/notifications");
    if (n) {
      setNotifications(n.items);
      setUnread(n.unread);
    }
  }, []);

  const loadRecent = useCallback(async () => {
    const page = await getJson<CursorPage<Job>>("/api/jobs?limit=15");
    if (page) upsert(page.items);
  }, [upsert]);

  // First load, then SSE with a polling fallback.
  useEffect(() => {
    let stopped = false;
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;

    void loadRecent();
    void loadNotifications();

    const startPolling = () => {
      if (poll || stopped) return;
      setLive(false);
      poll = setInterval(() => {
        void loadRecent();
        void loadNotifications();
      }, 2000);
      reconnect = setTimeout(connect, 30_000);
    };
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = null;
      if (reconnect) clearTimeout(reconnect);
      reconnect = null;
    };

    function connect() {
      if (stopped || typeof EventSource === "undefined") return startPolling();
      es?.close();
      es = new EventSource("/api/jobs/events");
      es.onopen = () => {
        stopPolling();
        setLive(true);
        void loadRecent(); // catch up on anything missed while disconnected
      };
      es.addEventListener("job", (e) => {
        const data = JSON.parse((e as MessageEvent).data) as { job: Job };
        upsert([data.job]);
      });
      es.addEventListener("notification", (e) => {
        const data = JSON.parse((e as MessageEvent).data) as { notification: AppNotification };
        setNotifications((prev) => [data.notification, ...prev.filter((n) => n.id !== data.notification.id)].slice(0, 20));
        setUnread((u) => u + 1);
      });
      es.onerror = () => {
        es?.close();
        es = null;
        startPolling();
      };
    }
    connect();
    return () => {
      stopped = true;
      es?.close();
      stopPolling();
    };
  }, [loadNotifications, loadRecent, upsert]);

  const track = useCallback((job: Job) => upsert([job]), [upsert]);

  const refresh = useCallback(
    async (id: string) => {
      const job = await getJson<Job>(`/api/jobs/${id}`);
      if (job) upsert([job]);
      return job;
    },
    [upsert],
  );

  const markRead = useCallback(async () => {
    setUnread(0);
    await fetch("/api/notifications/read", { method: "POST" }).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
  }, []);

  const value = useMemo(
    () => ({ jobs, notifications, unread, live, track, refresh, markRead }),
    [jobs, notifications, unread, live, track, refresh, markRead],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** "12 of 40 payslips" */
export function summary(j: Job): string {
  if (j.total > 0) return `${j.processed} of ${j.total} ${j.unit}${j.failed ? ` · ${j.failed} failed` : ""}`;
  return j.status === "done" ? "Ready" : j.status === "failed" ? "Failed" : `${j.progress}%`;
}
