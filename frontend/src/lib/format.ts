/** "12345.5" → "12,345.50 BDT". String math only: money never becomes a JS float. */
export function bdt(amount: string): string {
  const negative = amount.startsWith("-");
  const [int, frac = ""] = amount.replace("-", "").split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}.${frac.padEnd(2, "0").slice(0, 2)} BDT`;
}

/** "2026-12-01" → "Dec 2026" */
export function monthLabel(period: string): string {
  const [y, m] = period.split("-");
  const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${names[Number(m) - 1]} ${y}`;
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });
}

/** "staff.a@feepay.com" → "Staff A", "admin@feepay.com" → "Admin" (same rule as the API). */
export function personName(email: string): string {
  return email
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** Fee plans read as tiers: "Monthly Standard" → "Standard". */
export function planLabel(name: string): string {
  return name.replace(/^monthly\s+/i, "");
}
