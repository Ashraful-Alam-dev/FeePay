import { NextRequest, NextResponse } from "next/server";
import { API_URL } from "@/lib/api";

/**
 * GET /api/auth/renew?next=/students
 * Pages send the browser here when the 15-minute access cookie has expired. The path is
 * under /api/auth, so the refresh cookie comes along; we rotate it, pass the new
 * Set-Cookie headers back and return to the page, or go to /login if that fails.
 * This file route wins over the /api/* rewrite in next.config.ts.
 */
export async function GET(req: NextRequest) {
  const next = req.nextUrl.searchParams.get("next") ?? "/students";
  // Only same-site paths: "/x" yes, "//evil.com" or "https://..." no (open redirect).
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/students";

  const refresh = req.cookies.get("refresh_token")?.value;
  if (refresh) {
    let res: Response;
    try {
      res = await fetch(`${API_URL}/api/auth/refresh`, {
      method: "POST",
      headers: {
        cookie: `refresh_token=${refresh}`,
        "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    } catch {
      // API unreachable: don't crash, send the user to login with a plain notice.
      const login = new URL("/login", req.url);
      login.searchParams.set("next", safeNext);
      login.searchParams.set("notice", "unavailable");
      return NextResponse.redirect(login);
    }
    if (res.ok) {
      const out = NextResponse.redirect(new URL(safeNext, req.url));
      for (const c of res.headers.getSetCookie()) out.headers.append("set-cookie", c);
      return out;
    }
  }
  const login = new URL("/login", req.url);
  login.searchParams.set("next", safeNext);
  return NextResponse.redirect(login);
}
