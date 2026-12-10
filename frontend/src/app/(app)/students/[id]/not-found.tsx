import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-xl font-semibold">Student not found</h1>
      <Link href="/students" className="text-sm underline">Back to students</Link>
    </div>
  );
}
