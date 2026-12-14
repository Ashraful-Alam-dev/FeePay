import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-xl font-semibold">Student not found</h1>
      <p className="text-sm text-muted-foreground">This student does not exist or is outside your batch.</p>
      <Link href="/students" className="text-sm underline underline-offset-4">Back to students</Link>
    </div>
  );
}
