import { JobsView } from "./jobs-view";

export default function JobsPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Jobs</h1>
      <JobsView />
    </div>
  );
}
