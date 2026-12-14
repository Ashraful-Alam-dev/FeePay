import { Suspense } from "react";
import { currentRole } from "@/lib/session";
import { JobsView } from "./jobs-view";

export default function JobsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Background jobs</h1>
        <p className="text-sm text-muted-foreground">Status and history of scheduled and on-demand processing: invoicing, imports, reminders, payroll and reports.</p>
      </div>
      {/* The role comes from the cookie, which is request data, so it streams in. */}
      <Suspense fallback={<JobsView canRun={false} />}>
        <JobsSection />
      </Suspense>
    </div>
  );
}

/** Only admins get "Run now"; the API checks the role again. */
async function JobsSection() {
  return <JobsView canRun={(await currentRole()) === "admin"} />;
}
