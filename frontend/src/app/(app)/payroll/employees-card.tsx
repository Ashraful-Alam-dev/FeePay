"use client";

import { Pencil, Plus, UserRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { send } from "@/hooks/use-cursor-list";
import { bdt } from "@/lib/format";
import { SALARY_TYPES, type Employee, type SalaryType } from "@/lib/types";

/** Teachers and staff who get paid. Salary changes are recorded in the audit log. */
export function EmployeesCard({ onChanged }: { onChanged: () => void }) {
  const [list, setList] = useState<Employee[] | null>(null);
  const load = useCallback(() => send<Employee[]>("/api/employees").then(setList, (e) => toast.error((e as Error).message)), []);
  useEffect(() => void load(), [load]);

  const changed = () => {
    void load();
    onChanged();
  };

  async function toggle(e: Employee) {
    try {
      await send(`/api/employees/${e.id}`, { method: "PATCH", json: { active: !e.active } });
      toast.success(e.active ? `${e.name} is off future payrolls` : `${e.name} is back on payroll`);
      changed();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Employees</CardTitle>
          <CardDescription>Active employees are included in each month&apos;s payroll. Payslips are emailed to them.</CardDescription>
        </div>
        <EmployeeDialog onSaved={changed} />
      </CardHeader>
      <CardContent>
        {!list ? (
          <Skeleton className="h-48 w-full" />
        ) : !list.length ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <UserRound className="size-7 text-muted-foreground" />
            <p className="font-medium">No employees yet</p>
            <p className="text-sm text-muted-foreground">Add teaching and administrative staff to include them in payroll.</p>
          </div>
        ) : (
          <div className="@container/list">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="hidden @2xl/list:table-cell">Email</TableHead>
                <TableHead>Salary</TableHead>
                <TableHead>On payroll</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((e) => (
                <TableRow key={e.id} className={e.active ? "" : "opacity-60"}>
                  <TableCell>
                    <p className="font-medium">{e.name}</p>
                    <p className="text-xs text-muted-foreground">{e.designation}</p>
                    <p className="text-xs text-muted-foreground @2xl/list:hidden">{e.email}</p>
                  </TableCell>
                  <TableCell className="hidden text-sm @2xl/list:table-cell">{e.email}</TableCell>
                  <TableCell className="text-sm">
                    <Badge variant="outline" className="mr-2">{SALARY_TYPES[e.salaryType]}</Badge>
                    {bdt(e.rate)}
                  </TableCell>
                  <TableCell>
                    <Switch checked={e.active} onCheckedChange={() => toggle(e)} aria-label={`${e.name} on payroll`} />
                  </TableCell>
                  <TableCell>
                    <EmployeeDialog employee={e} onSaved={changed} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function EmployeeDialog({ employee, onSaved }: { employee?: Employee; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [type, setType] = useState<SalaryType>(employee?.salaryType ?? "fixed");

  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const body = {
      name: String(f.get("name")).trim(),
      email: String(f.get("email")).trim(),
      designation: String(f.get("designation")).trim(),
      salaryType: type,
      rate: String(f.get("rate")).trim(),
      ...(String(f.get("phone")).trim() ? { phone: String(f.get("phone")).trim() } : {}),
    };
    setBusy(true);
    try {
      await send(employee ? `/api/employees/${employee.id}` : "/api/employees", { method: employee ? "PATCH" : "POST", json: body });
      toast.success(employee ? `${body.name} updated` : `${body.name} added to payroll`);
      setOpen(false);
      onSaved();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger
        render={
          employee ? (
            <Button variant="ghost" size="icon" aria-label={`Edit ${employee.name}`}>
              <Pencil />
            </Button>
          ) : (
            <Button>
              <Plus /> Add employee
            </Button>
          )
        }
      />
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{employee ? `Edit ${employee.name}` : "Add a teacher or staff member"}</DialogTitle>
            <DialogDescription>
              {employee ? "A salary change applies from the next payroll run and is kept in the audit log." : "They join the next payroll sheet."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" name="name" defaultValue={employee?.name} required minLength={2} />
            <Field label="Role" name="designation" defaultValue={employee?.designation} placeholder="Physics teacher" required minLength={2} />
            <Field label="Email (for payslips)" name="email" type="email" defaultValue={employee?.email} required />
            <Field label="Phone (optional)" name="phone" defaultValue={employee?.phone ?? ""} pattern="01\d{9}" placeholder="01712345678" />
            <div className="grid gap-1.5">
              <Label htmlFor="salaryType">Paid</Label>
              <NativeSelect id="salaryType" value={type} onChange={(e) => setType(e.target.value as SalaryType)}>
                {Object.entries(SALARY_TYPES).map(([v, l]) => (
                  <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <Field
              label={type === "fixed" ? "Monthly salary (BDT)" : type === "per_class" ? "Per class (BDT)" : "Per hour (BDT)"}
              name="rate"
              inputMode="decimal"
              defaultValue={employee?.rate}
              pattern="\d{1,10}(\.\d{1,2})?"
              required
            />
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" disabled={busy} />}>Cancel</DialogClose>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : employee ? "Save" : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, name, ...rest }: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} {...rest} />
    </div>
  );
}
