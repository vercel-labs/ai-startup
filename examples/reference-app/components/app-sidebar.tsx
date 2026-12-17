"use client";

import * as React from "react";
import Link from "next/link";

import { ChatHistory } from "@/components/chat-history";
import { NavMain } from "@/components/nav-main";
import { NavSecondary } from "@/components/nav-secondary";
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
  CircleHelpIcon,
  CommandIcon,
  CreditCardIcon,
  PlugIcon,
  SearchIcon,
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
  {
    title: "Integrations",
    url: "/dashboard/integrations",
    icon: <PlugIcon />,
  },
  {
    title: "Billing",
    url: "/dashboard/billing",
    icon: <CreditCardIcon />,
  },
];

// Placeholders: point these at your own screens or delete the group.
const navSecondary = [
  { title: "Settings", url: "#", icon: <Settings2Icon /> },
  { title: "Get Help", url: "#", icon: <CircleHelpIcon /> },
  { title: "Search", url: "#", icon: <SearchIcon /> },
];

export function AppSidebar({
  user,
  ...props
}: React.ComponentProps<typeof Sidebar> & { user: NavUserAccount }) {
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
                <span className="text-base font-semibold">ai-startup</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={navMain} />
        <ChatHistory key={user.email} />
        <NavSecondary items={navSecondary} className="mt-auto" />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
    </Sidebar>
  );
}
