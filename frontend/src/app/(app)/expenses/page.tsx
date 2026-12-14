import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { currentRole } from "@/lib/session";
import { ExpensesSection } from "./expenses-section";

export default function ExpensesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Expenses />
    </Suspense>
  );
}

/** Both roles: staff submit (pending), the admin approves and pays (the API checks the role too). */
async function Expenses() {
  return <ExpensesSection isAdmin={(await currentRole()) === "admin"} />;
}
