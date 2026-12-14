import { redirect } from "next/navigation";

/** The payroll page opens on this month's sheet. */
export default function PayrollIndex() {
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit" }).format(new Date());
  redirect(`/payroll/${month}`);
}
