import "server-only";
import { cookies } from "next/headers";
import type { Role } from "./types";

export interface SessionUser { role: Role; email: string; batch: string | null }

// Who is signed in, read from the access token. Only used to pick menu items and
// buttons; we don't verify it here because the API checks the token on every request.
export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get("access_token")?.value;
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString()) as Partial<SessionUser>;
    return p.role && p.email ? { role: p.role, email: p.email, batch: p.batch ?? null } : null;
  } catch {
    return null;
  }
}

export async function currentRole(): Promise<Role | null> {
  return (await currentUser())?.role ?? null;
}
