"use client";

import { friendly, messageOf } from "@/lib/messages";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(() =>
    params.get("notice") === "unavailable" ? "We couldn't reach the server, so please sign in again." : null,
  );
  const [sending, setSending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSending(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    try {
      // Same origin (/api is proxied): the API's Set-Cookie lands on this site.
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      if (res.ok) {
        const next = params.get("next");
        // Each role starts on its own overview: admin the dashboard, staff their collections.
        const { user } = (await res.json().catch(() => ({}))) as { user?: { role?: string } };
        const home = user?.role === "admin" ? "/dashboard" : "/collect";
        router.replace(next?.startsWith("/") && !next.startsWith("//") && next !== "/students" ? next : home);
        router.refresh();
        return;
      }
      setError(
        res.status === 429
          ? `Too many attempts. Try again in ${res.headers.get("retry-after") ?? "a few"} seconds.`
          : res.status === 401
            ? "Wrong email or password."
            : friendly(res.status, await messageOf(res)),
      );
    } catch {
      setError(friendly(null));
    } finally {
      setSending(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>FeePay</CardTitle>
        <CardDescription>Sign in to record fees</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" autoComplete="username" required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <Button type="submit" disabled={sending}>{sending ? "Signing in…" : "Sign in"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
