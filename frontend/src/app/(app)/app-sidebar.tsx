"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FileText, HandCoins, History, LayoutDashboard, ListChecks, LogOut, MessageSquareText, Receipt, Trophy, Users, Wallet } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from "@/components/ui/sidebar";
import type { Role } from "@/lib/types";

const ITEMS = {
  dashboard: { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  collect: { href: "/collect", label: "My collections", icon: HandCoins },
  students: { href: "/students", label: "Students", icon: Users },
  staff: { href: "/staff", label: "Collection performance", icon: Trophy },
  expenses: { href: "/expenses", label: "Expenses", icon: Receipt },
  reminders: { href: "/reminders", label: "Fee reminders", icon: MessageSquareText },
  payroll: { href: "/payroll", label: "Payroll", icon: Wallet },
  jobs: { href: "/jobs", label: "Background jobs", icon: ListChecks },
  reports: { href: "/reports", label: "Financial reports", icon: FileText },
  audit: { href: "/audit", label: "Audit log", icon: History },
};

// Each role's menu, in order: the overview page comes first.
const MENU: Record<Role, (typeof ITEMS)[keyof typeof ITEMS][]> = {
  // Staff run fees and collection; the admin runs expenses, payroll and oversight.
  admin: [ITEMS.dashboard, ITEMS.students, ITEMS.expenses, ITEMS.payroll, ITEMS.staff, ITEMS.jobs, ITEMS.reports, ITEMS.audit],
  staff: [ITEMS.collect, ITEMS.students, ITEMS.expenses, ITEMS.reminders, ITEMS.jobs],
};

/** `nav` and `user` are streamed in by the layout once it knows who is signed in. */
export function AppSidebar({ nav, user }: { nav: ReactNode; user: ReactNode }) {
  const router = useRouter();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-1 py-1.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Wallet className="size-4" />
          </div>
          <div className="grid leading-tight group-data-[collapsible=icon]:hidden">
            <span className="font-semibold">FeePay</span>
            <span className="text-xs text-muted-foreground">School finance</span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>{nav}</SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        {user}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Log out"
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" });
                router.replace("/login");
              }}
            >
              <LogOut />
              <span>Log out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

export function NavSkeleton() {
  return (
    <SidebarMenu>
      {[0, 1, 2].map((i) => (
        // Fixed widths: a random width (shadcn's skeleton) can't be prerendered.
        <SidebarMenuItem key={i} className="flex h-8 items-center gap-2 px-2">
          <span className="size-4 rounded-md bg-sidebar-accent" />
          <span className="h-4 rounded-md bg-sidebar-accent group-data-[collapsible=icon]:hidden" style={{ width: `${60 - i * 10}%` }} />
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

export function RoleNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  return (
    <>
    <SidebarGroupLabel>{role === "admin" ? "Administration" : "Fee collection"}</SidebarGroupLabel>
    <SidebarMenu>
      {MENU[role].map(({ href, label, icon: Icon }) => (
        <SidebarMenuItem key={href}>
          <SidebarMenuButton
            isActive={pathname.startsWith(href)}
            tooltip={label}
            render={<Link href={href} onClick={() => setOpenMobile(false)} />}
          >
            <Icon />
            <span>{label}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
    </>
  );
}

export function UserBadge({ name, detail }: { name: string; detail: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md px-1 py-1.5">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-sm font-semibold text-emerald-700">
        {name.split(" ").map((w) => w[0]).join("").slice(0, 2)}
      </div>
      <div className="grid min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-sm font-medium">{name}</span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </div>
    </div>
  );
}
