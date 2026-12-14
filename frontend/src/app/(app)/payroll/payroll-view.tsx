"use client";

import { ChevronLeft, ChevronRight, FileText, Mail, Play, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { JobProgressCard } from "@/components/jobs/job-progress-card";
import { useActiveJob, useJob, useJobs } from "@/components/jobs/jobs-provider";
import { StatusBadge } from "@/components/jobs/job-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { send } from "@/hooks/use-cursor-list";
import { bdt, dateTime, monthLabel } from "@/lib/format";
import { SALARY_TYPES, type Job, type PayrollSheet, type PayrollStatus } from "@/lib/types";
import { EmployeesCard } from "./employees-card";

const RUN_STATUS: Record<PayrollStatus, string> = {
  draft: "Draft: fill in the sheet",
  calculating: "Calculating payslips",
  review: "Ready to review",
  sending: "Sending payslips",
  completed: "Payslips sent",
};
const RUN_TONE: Record<PayrollStatus, string> = {
  draft: "queued",
  calculating: "running",
  review: "partial",
  sending: "running",
  completed: "done",
};

const shift = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;

/**
 * One month's payroll (D-038): the sheet the admin fills in (classes, hours, bonus,
 * advance, deduction), "Run payroll" which works out every payslip and its PDF in the
 * background, then "Send payslips" which emails each one (now or at a set time).
 */
export function PayrollView({ month }: { month: string }) {
  const [sheet, setSheet] = useState<PayrollSheet | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"sheet" | "employees">("sheet");
  const { track } = useJobs();
  const label = monthLabel(`${month}-01`);

  const load = useCallback(async () => {
    const res = await fetch(`/api/payroll/runs/${month}`, { cache: "no-store" });
    if (res.status === 404) {
      setMissing(true);
      setSheet(null);
    } else if (res.ok) {
      setMissing(false);
      setSheet((await res.json()) as PayrollSheet);
    } else {
      toast.error("Payroll could not be loaded. Please try again.");
    }
    setLoading(false);
  }, [month]);
  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  // The jobs move the run along (calculating → review, sending → completed): reload on each step.
  const calc = useJob(sheet?.run.calcJobId);
  const mail = useJob(sheet?.run.emailJobId);
  useEffect(() => {
    if (calc || mail) void load();
  }, [calc?.processed, calc?.failed, calc?.status, mail?.processed, mail?.failed, mail?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const running = useActiveJob("payroll.calculate", `${month}-01`);
  const sending = useActiveJob("payroll.email", `${month}-01`);

  async function open() {
    try {
      setSheet(await send<PayrollSheet>(`/api/payroll/runs/${month}/draft`, { method: "POST" }));
      setMissing(false);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function run() {
    try {
      const r = await send<{ job: Job }>(`/api/payroll/runs/${month}/run`, {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
      });
      track(r.job);
      toast.success(`Payroll for ${label} started`, { description: `Working out ${r.job.total} payslips in the background.` });
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const status = sheet?.run.status;
  const editable = status === "draft" || status === "review";
  const rows = sheet?.rows ?? [];
  const sent = rows.filter((r) => r.payslip?.status === "emailed").length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Payroll</h1>
          <p className="text-sm text-muted-foreground">Monthly salary processing for teaching and administrative staff: prepare the sheet, run payroll, and issue payslips.</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Previous month" render={<Link href={`/payroll/${shift(month, -1)}`} />} nativeButton={false}>
            <ChevronLeft />
          </Button>
          <span className="min-w-36 text-center font-medium">{label}</span>
          <Button variant="outline" size="icon" aria-label="Next month" render={<Link href={`/payroll/${shift(month, 1)}`} />} nativeButton={false}>
            <ChevronRight />
          </Button>
        </div>
      </div>

      <div className="flex gap-2" role="tablist">
        <Button variant={tab === "sheet" ? "default" : "outline"} size="sm" role="tab" aria-selected={tab === "sheet"} onClick={() => setTab("sheet")}>
          <Wallet /> Payroll sheet
        </Button>
        <Button variant={tab === "employees" ? "default" : "outline"} size="sm" role="tab" aria-selected={tab === "employees"} onClick={() => setTab("employees")}>
          <Users /> Employees
        </Button>
      </div>

      {tab === "employees" ? (
        <EmployeesCard onChanged={load} />
      ) : loading ? (
        <Skeleton className="h-96 w-full" />
      ) : missing ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Wallet className="size-8 text-muted-foreground" />
            <p className="font-medium">No payroll for {label} yet</p>
            <p className="max-w-md text-sm text-muted-foreground">
              It opens by itself on the 1st of the month. Open it now to fill in classes, hours and bonuses for every active employee.
            </p>
            <Button onClick={open}>Open payroll for {label}</Button>
          </CardContent>
        </Card>
      ) : sheet ? (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Status" value={<StatusBadge status={RUN_TONE[sheet.run.status]} label={RUN_STATUS[sheet.run.status]} />} />
            <Stat label="People" value={String(rows.length)} />
            <Stat label="Gross pay" value={bdt(sheet.run.totalGross)} />
            <Stat label="Net pay" value={bdt(sheet.run.totalNet)} tone="text-emerald-700" />
          </div>

          {sheet.run.calcJobId && (status === "calculating" || calc?.status === "failed" || (calc?.failed ?? 0) > 0) && (
            <JobProgressCard jobId={sheet.run.calcJobId} onRetried={load} />
          )}
          {sheet.run.emailJobId && <JobProgressCard jobId={sheet.run.emailJobId} onRetried={load} />}
          {sheet.run.sendAt && status === "sending" && sent === 0 && (
            <p className="text-sm text-muted-foreground">Payslip emails are scheduled for {dateTime(sheet.run.sendAt)}.</p>
          )}

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">Sheet for {label}</CardTitle>
                <CardDescription>
                  {editable
                    ? "Changes save when you leave a box. Then run payroll to make the payslips."
                    : status === "calculating"
                      ? "Payslips are being worked out; the sheet unlocks when it finishes."
                      : "Payslips are sent; the sheet is locked."}
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={run} disabled={!editable || !!running || !rows.length}>
                  <Play /> {running ? "Running…" : status === "review" ? "Run again" : `Run payroll for ${label}`}
                </Button>
                <SendButton month={month} label={label} disabled={status !== "review" || !!sending} count={rows.length} net={sheet.run.totalNet} onSent={(j) => { track(j); void load(); }} />
              </div>
            </CardHeader>
            <CardContent className="@container/sheet">
              {!rows.length ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No employees on this payroll sheet. Add active employees, then reopen the month.</p>
              ) : (
                <>
                  {/* Table when the card is wide enough for every column; cards below that. */}
                  <div className="hidden @3xl/sheet:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead className="hidden @4xl/sheet:table-cell">Pay basis</TableHead>
                          <TableHead className="w-24">Classes / hrs</TableHead>
                          <TableHead className="w-24">Bonus</TableHead>
                          <TableHead className="w-24">Advance</TableHead>
                          <TableHead className="w-24">Deduction</TableHead>
                          <TableHead className="text-right">Net pay</TableHead>
                          <TableHead className="hidden @4xl/sheet:table-cell">Payslip</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((r) => (
                          <SheetRow key={r.employee.id} month={month} row={r} editable={editable} onSaved={load} />
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <ul className="grid gap-2 @3xl/sheet:hidden">
                    {rows.map((r) => (
                      <SheetRow key={r.employee.id} month={month} row={r} editable={editable} onSaved={load} card />
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <Card size="sm">
      <CardContent>
        <p className="text-xs text-muted-foreground">{label}</p>
        <div className={`mt-1 text-lg font-semibold tabular-nums ${tone}`}>{value}</div>
      </CardContent>
    </Card>
  );
}

type Row = PayrollSheet["rows"][number];

function SheetRow({ month, row, editable, onSaved, card = false }: { month: string; row: Row; editable: boolean; onSaved: () => void; card?: boolean }) {
  const { employee: e, entry, payslip } = row;
  const units = e.salaryType === "per_class" ? "classes" : e.salaryType === "per_hour" ? "hours" : null;

  async function save(field: string, raw: string, current: string | number) {
    const value = raw.trim() || "0";
    if (value === String(current)) return;
    if (field === "classes" ? !/^\d{1,3}$/.test(value) : field === "hours" ? !/^\d{1,3}(\.\d{1,2})?$/.test(value) : !AMOUNT.test(value)) {
      toast.error(`Enter a valid ${field} (for example 12 or 12.50).`);
      return;
    }
    try {
      await send(`/api/payroll/runs/${month}/entries/${e.id}`, {
        method: "PATCH",
        json: { [field]: field === "classes" ? Number(value) : value },
      });
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const box = (field: "classes" | "hours" | "bonus" | "advance" | "deduction", value: string | number) => (
    <Input
      key={`${field}-${value}`}
      defaultValue={String(value)}
      inputMode="decimal"
      aria-label={`${field} for ${e.name}`}
      className="h-8 w-full tabular-nums"
      disabled={!editable}
      onBlur={(ev) => save(field, ev.target.value, value)}
      onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
    />
  );

  const basis = (
    <>
      {SALARY_TYPES[e.salaryType]} · {bdt(e.rate)}
      {e.salaryType === "fixed" ? " / month" : e.salaryType === "per_class" ? " / class" : " / hour"}
    </>
  );
  const unitsBox = units === "classes" ? box("classes", entry.classes) : units === "hours" ? box("hours", Number(entry.hours).toString()) : null;
  const slip = payslip ? (
    <div className="flex items-center gap-2">
      <StatusBadge
        status={payslip.status === "emailed" ? "done" : payslip.status === "failed" ? "failed" : payslip.status === "generated" ? "partial" : "queued"}
        label={payslip.status === "generated" ? "PDF ready" : payslip.status}
      />
      {payslip.hasPdf && (
        <a href={`/api/payroll/payslips/${payslip.id}/pdf`} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label={`Payslip PDF for ${e.name}`}>
          <FileText className="size-4" />
        </a>
      )}
    </div>
  ) : (
    <span className="text-xs text-muted-foreground">Not run</span>
  );
  const slipError = payslip?.error && <p className="mt-1 max-w-48 text-xs text-red-700">{payslip.error}</p>;
  const net = payslip ? bdt(payslip.net) : "—";

  if (card) {
    const field = (name: string, control: React.ReactNode) => (
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {name}
        {control}
      </label>
    );
    return (
      <li className="rounded-lg border p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-medium">{e.name}</p>
            <p className="truncate text-xs text-muted-foreground">{e.designation} · {basis}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="font-semibold tabular-nums">{net}</p>
            <div className="mt-1 flex justify-end">{slip}</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 @md/sheet:grid-cols-4">
          {unitsBox && field(units === "classes" ? "Classes" : "Hours", unitsBox)}
          {field("Bonus", box("bonus", Number(entry.bonus).toString()))}
          {field("Advance", box("advance", Number(entry.advance).toString()))}
          {field("Deduction", box("deduction", Number(entry.deduction).toString()))}
        </div>
        {slipError}
      </li>
    );
  }

  return (
    <TableRow>
      <TableCell className="max-w-56">
        <p className="truncate font-medium">{e.name}</p>
        <p className="truncate text-xs text-muted-foreground">{e.designation}</p>
        <p className="truncate text-xs text-muted-foreground @4xl/sheet:hidden">{basis}</p>
      </TableCell>
      <TableCell className="hidden text-sm @4xl/sheet:table-cell">
        {SALARY_TYPES[e.salaryType]}
        <p className="text-xs text-muted-foreground">{bdt(e.rate)}{e.salaryType === "fixed" ? " / month" : e.salaryType === "per_class" ? " / class" : " / hour"}</p>
      </TableCell>
      <TableCell>{unitsBox ?? <span className="text-xs text-muted-foreground">—</span>}</TableCell>
      <TableCell>{box("bonus", Number(entry.bonus).toString())}</TableCell>
      <TableCell>{box("advance", Number(entry.advance).toString())}</TableCell>
      <TableCell>{box("deduction", Number(entry.deduction).toString())}</TableCell>
      <TableCell className="text-right font-medium tabular-nums">
        {net}
        <div className="mt-1 flex flex-col items-end @4xl/sheet:hidden">{slip}{slipError}</div>
      </TableCell>
      <TableCell className="hidden @4xl/sheet:table-cell">
        {slip}
        {slipError}
      </TableCell>
    </TableRow>
  );
}

function SendButton({ month, label, disabled, count, net, onSent }: { month: string; label: string; disabled: boolean; count: number; net: string; onSent: (j: Job) => void }) {
  const [when, setWhen] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" disabled={disabled}>
          <Mail /> Send payslips
        </Button>
      }
      disabled={disabled}
      title={`Email ${count} payslips for ${label}?`}
      description={
        <>
          Each person gets their payslip PDF by email. Total net pay <b>{bdt(net)}</b>. After this the sheet is locked and payroll cannot be run again for {label}.
        </>
      }
      confirmLabel={when ? "Schedule" : "Send now"}
      onConfirm={async () => {
        try {
          const r = await send<{ job: Job }>(`/api/payroll/runs/${month}/send`, {
            method: "POST",
            headers: { "idempotency-key": crypto.randomUUID() },
            json: when ? { sendAt: new Date(when).toISOString() } : {},
          });
          onSent(r.job);
          toast.success(when ? `Payslips scheduled for ${dateTime(new Date(when).toISOString())}` : "Payslips are being emailed");
        } catch (e) {
          toast.error((e as Error).message);
          return false;
        }
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="send-at">Send later (optional)</Label>
        <Input id="send-at" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        <p className="text-xs text-muted-foreground">Leave blank to send immediately. Emails are delivered gradually and retried automatically on failure.</p>
      </div>
    </ConfirmDialog>
  );
}
