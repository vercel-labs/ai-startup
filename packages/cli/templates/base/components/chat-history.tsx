"use client";

import { ChevronDownIcon, MessageSquareIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

type Chat = { id: string; title: string };
type Page = { chats: Chat[]; more: boolean };

export function ChatHistory() {
  const pathname = usePathname();
  const query = useSearchParams();
  const active = pathname === "/dashboard/agent" ? query.get("chat") : null;
  const { setOpenMobile } = useSidebar();
  const [page, setPage] = useState<Page>({ chats: [], more: false });
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  useEffect(() => {
    function refresh() {
      setOffset(0);
      setRevision((value) => value + 1);
    }
    window.addEventListener("chat-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("chat-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/private/chats?offset=${offset}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const data: Page = await response.json();
        if (controller.signal.aborted) return;
        setPage((previous) => {
          if (!offset) return data;
          const chats = new Map(previous.chats.map((chat) => [chat.id, chat]));
          for (const chat of data.chats) chats.set(chat.id, chat);
          return { chats: [...chats.values()], more: data.more };
        });
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }
    void load();
    return () => controller.abort();
  }, [offset, revision]);

  if (!page.chats.length && status !== "error") return null;
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Recent chats</SidebarGroupLabel>
      <SidebarMenu aria-label="Chat history">
        {page.chats.map(({ id, title }) => (
          <SidebarMenuItem key={id}>
            <SidebarMenuButton asChild isActive={active === id}>
              <Link
                href={`/dashboard/agent?chat=${encodeURIComponent(id)}`}
                prefetch={false}
                title={title}
                aria-current={active === id ? "page" : undefined}
                onClick={() => setOpenMobile(false)}
              >
                <MessageSquareIcon className="text-muted-foreground" />
                <span>{title}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
        {(status === "error" || page.more) && (
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              disabled={status === "loading"}
              onClick={() => {
                setStatus("loading");
                if (status === "error") setRevision((value) => value + 1);
                else setOffset(page.chats.length);
              }}
            >
              <ChevronDownIcon />
              {status === "error"
                ? "Retry loading chats"
                : status === "loading"
                  ? "Loading…"
                  : "Show older chats"}
            </SidebarMenuButton>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}
