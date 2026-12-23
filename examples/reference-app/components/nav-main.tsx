"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { MessageCirclePlusIcon } from "lucide-react";

export function NavMain({
  items,
}: {
  items: {
    title: string;
    url: string;
    icon?: React.ReactNode;
  }[];
}) {
  const { setOpenMobile } = useSidebar();
  const pathname = usePathname();
  const chat = useSearchParams().get("chat");
  const isActive = (url: string) =>
    !(url === "/dashboard/agent" && chat) &&
    (pathname === url || pathname.startsWith(`${url}/`));
  return (
    <SidebarGroup>
      <SidebarGroupContent className="flex flex-col gap-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              tooltip="Start chat"
              className="min-w-8 bg-primary text-primary-foreground duration-200 ease-linear hover:bg-primary/90 hover:text-primary-foreground active:bg-primary/90 active:text-primary-foreground"
            >
              {/* A new chat must also reset the mounted draft after Eve updates its URL in place. */}
              <Link
                href="/dashboard/agent"
                onClick={() => setOpenMobile(false)}
                onNavigate={(event) => {
                  if (pathname !== "/dashboard/agent") return;
                  window.dispatchEvent(new Event("start-chat"));
                  if (!window.location.search) event.preventDefault();
                }}
              >
                <MessageCirclePlusIcon />
                <span>Start chat</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.title}>
              <SidebarMenuButton
                asChild
                tooltip={item.title}
                isActive={isActive(item.url)}
              >
                <Link href={item.url} onClick={() => setOpenMobile(false)}>
                  {item.icon}
                  <span>{item.title}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
