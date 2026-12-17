"use client";

import type * as React from "react";
import Link from "next/link";

import { ChatHistory } from "@/components/chat-history";
import { NavMain } from "@/components/nav-main";

import { type NavUserAccount, NavUser } from "@/components/nav-user";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
  CalendarClockIcon,
  BookOpenIcon,
  CommandIcon,
  Settings2Icon,
  SparklesIcon,
} from "lucide-react";

const navMain = [
  {
    title: "Assistant",
    url: "/dashboard/agent",
    icon: <SparklesIcon />,
  },
  {
    title: "Schedules",
    url: "/dashboard/schedules",
    icon: <CalendarClockIcon />,
  },
  { title: "Skills", url: "/dashboard/skills", icon: <BookOpenIcon /> },
  // ai-startup:begin sidebar-nav
  // ai-startup:end sidebar-nav
  { title: "Settings", url: "/dashboard/settings", icon: <Settings2Icon /> },
];

export function AppSidebar({
  user,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  user: NavUserAccount;
}) {
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="data-[slot=sidebar-menu-button]:p-1.5!"
            >
              <Link href="/dashboard/agent">
                <CommandIcon className="size-5!" />
                <span className="truncate text-base font-semibold">
                  {"__AI_STARTUP_PROJECT_TITLE__"}
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={navMain} />
        <ChatHistory key={user.email} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
    </Sidebar>
  );
}
