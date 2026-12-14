"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { messageOf, friendly } from "@/lib/messages";
import type { CursorPage } from "@/lib/types";

/**
 * Loads a cursor-paginated API list ("Load more" appends the next page). Changing
 * `url` (e.g. a filter) starts over from the first page. Requests that come back out
 * of order are ignored.
 */
export function useCursorList<T extends { id: string }>(url: string | null) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const fetchPage = useCallback(
    async (cursor: string | null) => {
      if (!url) return null;
      const sep = url.includes("?") ? "&" : "?";
      const res = await fetch(`${url}${cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(friendly(res.status, await messageOf(res)));
      return (await res.json()) as CursorPage<T>;
    },
    [url],
  );

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchPage(null);
      if (mine !== seq.current || !page) return;
      setItems(page.items);
      setNext(page.nextCursor);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const loadMore = useCallback(async () => {
    if (!next) return;
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage(next);
      if (mine !== seq.current || !page) return;
      setItems((prev) => [...prev, ...page.items.filter((i) => !prev.some((p) => p.id === i.id))]);
      setNext(page.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, next]);

  /** Replace one row in place after an action (approve, pay...). */
  const patch = useCallback((row: T) => setItems((prev) => prev.map((p) => (p.id === row.id ? { ...p, ...row } : p))), []);
  const prepend = useCallback((row: T) => setItems((prev) => [row, ...prev.filter((p) => p.id !== row.id)]), []);
  const drop = useCallback((id: string) => setItems((prev) => prev.filter((p) => p.id !== id)), []);

  return { items, hasMore: !!next, loading, loadingMore, error, reload, loadMore, patch, prepend, drop };
}

/** fetch() for actions: JSON in/out, throws a readable message on failure. */
export async function send<T>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: json !== undefined ? { "content-type": "application/json", ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (!res.ok) throw new Error(friendly(res.status, await messageOf(res)));
  return (res.status === 204 ? null : await res.json()) as T;
}
