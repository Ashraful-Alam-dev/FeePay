import { Suspense } from "react";
import { SectionBoundary } from "@/components/section-boundary";
import { Skeleton } from "@/components/ui/skeleton";
import { api, requireToken, unwrap } from "@/lib/api";
import type { StudentPage, User } from "@/lib/types";
import { ImportPanel } from "./import-panel";
import { StudentsTable } from "./students-table";

export default function StudentsPage({ searchParams }: PageProps<"/students">) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Students</h1>
        <p className="text-sm text-muted-foreground">Search, open a student to add invoices or record payments.</p>
      </div>
      <SectionBoundary title="Student list">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <StudentsSection searchParams={searchParams} />
        </Suspense>
      </SectionBoundary>
    </div>
  );
}

/** Not cached: every page/search is a fresh query (the database does the paging). */
async function StudentsSection({ searchParams }: { searchParams: PageProps<"/students">["searchParams"] }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = one(sp.q).slice(0, 50);
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const pageSize = [10, 20, 50].includes(Number(one(sp.pageSize))) ? Number(one(sp.pageSize)) : 20;
  const here = `/students?${new URLSearchParams({ q, page: String(page), pageSize: String(pageSize) })}`;

  const token = await requireToken(here);
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...(q ? { q } : {}) });
  const [students, me] = await Promise.all([
    api<StudentPage>(`/students?${query}`, token),
    api<{ user: User }>("/auth/me", token),
  ]);
  const data = unwrap(students, here);
  const user = unwrap(me, here).user;

  return (
    <div className="flex flex-col gap-4">
      {user.role === "admin" && <ImportPanel />}
      <StudentsTable page={data} q={q} />
    </div>
  );
}
