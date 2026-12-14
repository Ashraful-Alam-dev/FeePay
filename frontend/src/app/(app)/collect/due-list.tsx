"use client";

import { BellRing, Check, HandCoins, Phone, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { bdt } from "@/lib/format";
import type { DueStudent } from "@/lib/types";
import { remindGuardian } from "./actions";

type Filter = "all" | "overdue";

/** Everyone in my batch who owes money, most overdue first, with quick actions. */
export function DueList({ students }: { students: DueStudent[] }) {
  const [filter, setFilter] = useState<Filter>("overdue");
  const [q, setQ] = useState("");
  const overdueCount = students.filter((s) => s.overdueInvoices > 0).length;

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return students.filter(
      (s) =>
        (filter === "all" || s.overdueInvoices > 0) &&
        (!term || s.name.toLowerCase().includes(term) || s.studentCode.toLowerCase().includes(term)),
    );
  }, [students, filter, q]);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="text-base">Outstanding balances</CardTitle>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="inline-flex rounded-md border p-0.5 text-sm" role="tablist">
            {([["overdue", `Overdue (${overdueCount})`], ["all", `All (${students.length})`]] as const).map(([v, label]) => (
              <button
                key={v}
                role="tab"
                aria-selected={filter === v}
                onClick={() => setFilter(v)}
                className={`flex-1 rounded px-3 py-1 whitespace-nowrap transition-colors ${filter === v ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a student" className="pl-8 sm:w-56" />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {students.length === 0 ? "Everyone in your batch is paid up. 🎉" : q ? `No student matches "${q}".` : "No overdue accounts in your batch."}
          </p>
        ) : (
          <ul className="divide-y">
            {shown.map((s) => <DueRow key={s.id} s={s} />)}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function DueRow({ s }: { s: DueStudent }) {
  const router = useRouter();
  const [reminded, setReminded] = useState(s.remindedToday);
  const [pending, start] = useTransition();

  function remind() {
    start(async () => {
      const r = await remindGuardian(s.id);
      if (r.ok) {
        setReminded(true);
        toast.success(`Reminder queued for ${s.name}`, { description: r.message });
        router.refresh();
      } else {
        if (/already/i.test(r.message)) setReminded(true);
        toast.error(r.message);
      }
    });
  }

  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/students/${s.id}`} className="font-medium hover:underline">{s.name}</Link>
          <span className="text-xs text-muted-foreground">{s.studentCode}</span>
          {s.overdueInvoices > 0 && <Badge variant="destructive">{s.overdueInvoices} overdue</Badge>}
        </div>
        <p className="text-sm">
          <span className="font-semibold tabular-nums text-amber-700">{bdt(s.owed)}</span>
          <span className="text-muted-foreground"> · {s.openInvoices} open · due since {s.oldestDueDate}</span>
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:flex sm:shrink-0">
        <Button size="sm" variant="outline" nativeButton={false} render={<a href={`tel:${s.guardianPhone}`} />}>
          <Phone /> Call
        </Button>
        <Button size="sm" variant="outline" disabled={pending || reminded || s.overdueInvoices === 0} onClick={remind}>
          {reminded ? <><Check /> Reminded</> : <><BellRing /> {pending ? "Sending…" : "Remind"}</>}
        </Button>
        <Button size="sm" nativeButton={false} render={<Link href={`/students/${s.id}`} />}>
          <HandCoins /> Collect
        </Button>
      </div>
    </li>
  );
}
