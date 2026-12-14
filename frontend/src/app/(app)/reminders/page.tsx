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

async function Reminders() {
  return <RemindersView isAdmin={(await currentRole()) === "admin"} />;
}
