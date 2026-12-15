"use client";

import { FileDown } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { friendly, messageOf } from "@/lib/messages";

// Today's date in Dhaka, as the API counts days (YYYY-MM-DD).
const dhakaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12

/** Quick ranges, worked out from the Dhaka date. */
function presets(today: string): { label: string; from: string; to: string }[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const [ly, lm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const q = Math.floor((m - 1) / 3) * 3 + 1;
  return [
    { label: "This month", from: `${y}-${pad(m)}-01`, to: today },
    { label: "Last month", from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(lastDay(ly, lm))}` },
    { label: "This quarter", from: `${y}-${pad(q)}-01`, to: today },
    { label: "This year", from: `${y}-01-01`, to: today },
  ];
}

/** Picks a date range and downloads the PDF summary report from the API. */
export function ReportDownload() {
  const today = dhakaToday();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const invalid = !from || !to || from > to;

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(`/api/reports/statement?${new URLSearchParams({ from, to })}`);
      if (res.status === 401) {
        // A route handler, not a page: it needs a full navigation to receive the refresh cookie.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/api/auth/renew?next=/reports";
        return;
      }
      if (!res.ok) {
        toast.error(friendly(res.status, await messageOf(res)));
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `feepay-report-${from}-to-${to}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("Report downloaded");
    } catch {
      toast.error(friendly(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Fee collection statement (PDF)</CardTitle>
        <CardDescription>A printable statement of billing, collections, batches, payment methods and fee types for the selected period.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {presets(today).map((p) => (
            <Button
              key={p.label}
              size="sm"
              variant={from === p.from && to === p.to ? "secondary" : "outline"}
              onClick={() => {
                setFrom(p.from);
                setTo(p.to);
              }}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-from">From</Label>
            <Input id="report-from" type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} className="w-44" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-to">To</Label>
            <Input id="report-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-44" />
          </div>
          <Button onClick={download} disabled={busy || invalid}>
            <FileDown className="size-4" /> {busy ? "Preparing…" : "Download PDF"}
          </Button>
        </div>
        {from > to && <p className="text-sm text-destructive">The start date must be on or before the end date.</p>}
      </CardContent>
    </Card>
  );
}
