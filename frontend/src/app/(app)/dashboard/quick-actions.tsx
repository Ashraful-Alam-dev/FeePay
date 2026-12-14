"use client";

import { BellRing, FileBarChart, Receipt, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useActiveJob } from "@/components/jobs/jobs-provider";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";

const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit" }).format(new Date());

/**
 * The admin's common jobs, one click away. Each shows a spinner while its background
 * job runs (live from the job stream), and expenses shows how many wait for approval.
 */
export function QuickActions() {
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    fetch("/api/expenses/summary", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { pending?: { count: number } } | null) => setPending(s?.pending?.count ?? null))
      .catch(() => undefined);
  }, []);
  const payroll = useActiveJob("payroll.");
  const reminders = useActiveJob("reminders.daily");
  const report = useActiveJob("report.generate");

  const actions = [
    { href: "/expenses?status=pending", icon: Receipt, title: "Approve expenses", text: "Bills staff submitted", badge: pending ? `${pending} waiting` : null, busy: false },
    { href: `/payroll/${thisMonth()}`, icon: Wallet, title: "Run payroll", text: "Sheet, payslips, emails", badge: null, busy: !!payroll },
    { href: "/reminders", icon: BellRing, title: "Fee reminders", text: "Outbox and today's run", badge: null, busy: !!reminders },
    { href: "/reports", icon: FileBarChart, title: "Finance reports", text: "P&L, batches, defaulters", badge: null, busy: !!report },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {actions.map((a) => (
        <Link key={a.title} href={a.href} className="group rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <Card size="sm" className="h-full transition-colors group-hover:border-primary/40 group-hover:bg-muted/40">
            <CardContent className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                {a.busy ? <Spinner className="size-4" /> : <a.icon className="size-4" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-medium">
                  {a.title}
                  {a.badge && <Badge variant="outline" className="border-amber-300 text-amber-800">{a.badge}</Badge>}
                </span>
                <span className="block truncate text-xs text-muted-foreground">{a.busy ? "Running now…" : a.text}</span>
              </span>
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}
