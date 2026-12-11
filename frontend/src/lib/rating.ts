// Shared by server and client components.
/** Good / average / needs follow-up, from this month's collection rate. */
export function rating(rate: number | null) {
  if (rate === null) return { label: "No bills yet", variant: "outline" as const, bar: "bg-muted-foreground" };
  if (rate >= 80) return { label: "Good", variant: "secondary" as const, bar: "bg-emerald-600" };
  if (rate >= 50) return { label: "Average", variant: "outline" as const, bar: "bg-amber-500" };
  return { label: "Needs follow-up", variant: "destructive" as const, bar: "bg-rose-600" };
}
