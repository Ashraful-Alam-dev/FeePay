import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { friendly } from "./messages";

/** Where the Next.js server reaches the NestJS API (server-only env var). */
export const API_URL = process.env.API_URL ?? "http://localhost:4000";

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string };

const TIMEOUT_MS = 10_000;
const RETRY_DELAYS_MS = [300, 1000]; // reads only: two more tries on a network error or 502/503/504
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One API call from the Next.js server, with the user's access token.
 * - Every call has a timeout, so a hung API can't hang the page.
 * - Reads (GET) are retried on network errors and 502/503/504. Writes are never
 *   retried here: the payment form retries itself with the same Idempotency-Key.
 * - 4xx answers are returned as values with a plain message.
 * - 5xx and network errors throw a plain message, so a cached function never stores
 *   them and the nearest error boundary shows a "Try again" card.
 */
export async function api<T>(path: string, token: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const isRead = !init.method || init.method === "GET";
  const attempts = isRead ? RETRY_DELAYS_MS.length + 1 : 1;

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API_URL}/api${path}`, {
        ...init,
        headers: { ...init.headers, cookie: `access_token=${token}`, "content-type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      if (attempt + 1 < attempts) { await sleep(RETRY_DELAYS_MS[attempt]); continue; }
      throw new Error(friendly(null));
    }
    if ([502, 503, 504].includes(res.status) && attempt + 1 < attempts) {
      await sleep(RETRY_DELAYS_MS[attempt]);
      continue;
    }
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    if (res.status >= 500) throw new Error(friendly(res.status, body?.message));
    if (!res.ok) return { ok: false, status: res.status, message: friendly(res.status, body?.message) };
    return { ok: true, data: body as T };
  }
}

/** The access token, or a trip through /api/auth/renew (refresh cookie) and back to `here`. */
export async function requireToken(here: string): Promise<string> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) redirect(renewUrl(here));
  return token;
}

export const renewUrl = (here: string) => `/api/auth/renew?next=${encodeURIComponent(here)}`;

/** Turn a failed result into the right navigation: 401 → renew the session, else throw a plain message. */
export function unwrap<T>(result: ApiResult<T>, here: string): T {
  if (result.ok) return result.data;
  if (result.status === 401) redirect(renewUrl(here));
  throw new Error(result.message);
}
