/**
 * Turns any failure into one short sentence a user can act on.
 * The API already sends plain sentences for its own 4xx errors, so those are kept.
 * Status codes, stack traces and library text are never shown.
 */
export const MSG = {
  offline: "Can't reach the server. Check your connection and try again.",
  session: "Your session has ended. Please sign in again.",
  forbidden: "You don't have permission to do that.",
  notFound: "We couldn't find that. It may have been removed.",
  busy: "Too many attempts. Please wait a moment and try again.",
  unavailable: "The service is busy right now. Please try again in a moment.",
  generic: "Something went wrong. Please try again.",
} as const;

/** Looks like a sentence meant for people (not "HTTP 500", "TypeError: ...", JSON, SQL). */
function isPlain(message: unknown): message is string {
  return (
    typeof message === "string" &&
    message.length > 0 &&
    message.length < 200 &&
    !/error:|exception|stack|sql|econn|undefined|null|\{|<|http \d/i.test(message)
  );
}

export function friendly(status: number | null, message?: unknown): string {
  if (status === null) return MSG.offline;
  if (status === 401) return MSG.session;
  if (status === 403) return MSG.forbidden;
  if (status === 429) return MSG.busy;
  if (status === 503 || status === 502 || status === 504) return isPlain(message) ? message : MSG.unavailable;
  if (status >= 500) return MSG.generic;
  if (status === 404) return isPlain(message) ? message : MSG.notFound;
  return isPlain(message) ? message : MSG.generic;
}

/** Reads `message` from an error response body without ever throwing. */
export async function messageOf(res: Response): Promise<unknown> {
  const body = await res.json().catch(() => null);
  return body && typeof body === "object" ? (body as { message?: unknown }).message : undefined;
}

/** Stored error text (job runs, imports) can be raw library output; show it only if it reads like a sentence. */
export function readable(message: string | null | undefined, fallback: string): string {
  return isPlain(message) ? message : fallback;
}
