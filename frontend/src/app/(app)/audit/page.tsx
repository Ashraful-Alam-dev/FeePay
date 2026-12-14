import { ShieldAlert } from "lucide-react";
import { Suspense } from "react";
import { SectionBoundary } from "@/components/section-boundary";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, requireToken, unwrap } from "@/lib/api";
import type { AuditPage } from "@/lib/types";
import { AUDIT_ENTITIES } from "@/lib/types";
import { AuditTable } from "./audit-table";

export default function AuditLogPage({ searchParams }: PageProps<"/audit">) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Audit log</h1>
        <p className="text-sm text-muted-foreground">A complete, tamper-evident record of every action taken by users and automated jobs, including failed attempts.</p>
      </div>
      <SectionBoundary title="Audit log">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <AuditSection searchParams={searchParams} />
        </Suspense>
      </SectionBoundary>
    </div>
  );
}

async function AuditSection({ searchParams }: { searchParams: PageProps<"/audit">["searchParams"] }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = one(sp.q).slice(0, 100);
  const outcome = ["success", "failed"].includes(one(sp.outcome)) ? one(sp.outcome) : "";
  const entity = Object.keys(AUDIT_ENTITIES).includes(one(sp.entity)) ? one(sp.entity) : "";
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const pageSize = [10, 20, 50].includes(Number(one(sp.pageSize))) ? Number(one(sp.pageSize)) : 20;
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    ...(q ? { q } : {}),
    ...(outcome ? { outcome } : {}),
    ...(entity ? { entity } : {}),
  });
  const here = `/audit?${query}`;

  const token = await requireToken(here);
  const result = await api<AuditPage>(`/audit?${query}`, token);
  if (!result.ok && result.status === 403) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
          <ShieldAlert className="size-6 text-muted-foreground" />
          <p className="font-medium">Only an admin can see the audit log.</p>
        </CardContent>
      </Card>
    );
  }
  return <AuditTable page={unwrap(result, here)} q={q} outcome={outcome} entity={entity} />;
}
