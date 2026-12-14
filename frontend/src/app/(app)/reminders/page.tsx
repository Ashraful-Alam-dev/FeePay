import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { currentRole } from "@/lib/session";
import { RemindersView } from "./reminders-view";

export default function RemindersPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Reminders />
    </Suspense>
  );
}

// Fee reminders are the staff's (their own batch); the admin has no page here.
async function Reminders() {
  if ((await currentRole()) === "admin") redirect("/dashboard");
  return <RemindersView />;
}
