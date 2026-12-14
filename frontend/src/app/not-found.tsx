import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted-foreground">The page you requested does not exist or has been moved.</p>
      <Link href="/students" className="text-sm underline underline-offset-4">Go to students</Link>
    </div>
  );
}
