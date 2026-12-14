import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Suspense } from "react";
import { JobsProvider } from "@/components/jobs/jobs-provider";
import { NotificationBell } from "@/components/jobs/notification-bell";
import { personName } from "@/lib/format";
import { currentUser } from "@/lib/session";
import { AppSidebar, NavSkeleton, RoleNav, UserBadge } from "./app-sidebar";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <JobsProvider>
    <SidebarProvider>
      <AppSidebar
        nav={
          <Suspense fallback={<NavSkeleton />}>
            <Nav />
          </Suspense>
        }
        user={
          <Suspense fallback={null}>
            <User />
          </Suspense>
        }
      />
      <SidebarInset className="min-w-0 bg-neutral-100">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-5" />
          <span className="text-sm text-muted-foreground">FeePay</span>
          <div className="ml-auto flex items-center gap-1">
            <NotificationBell />
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl min-w-0 flex-1 p-3 sm:p-4 md:p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
    </JobsProvider>
  );
}

// The menu depends on the role in the access token (the API enforces it anyway).
async function Nav() {
  const user = await currentUser();
  return <RoleNav role={user?.role ?? "staff"} />;
}

async function User() {
  const user = await currentUser();
  if (!user) return null;
  return <UserBadge name={personName(user.email)} detail={user.role === "admin" ? "Administrator · All batches" : `Staff · Batch ${user.batch}`} />;
}
