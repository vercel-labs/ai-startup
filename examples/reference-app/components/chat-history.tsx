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
import { Skeleton } from "@/components/ui/skeleton";
import type { ChatCursor, ChatPage } from "@/lib/agent/chat-history";

type History = ChatPage & { loadedOlder?: boolean };

export function ChatHistory() {
  const pathname = usePathname();
  const query = useSearchParams();
  const active = pathname === "/dashboard/agent" ? query.get("chat") : null;
  const { setOpenMobile } = useSidebar();
  const [intent, setIntent] = useState<string>();
  const [page, setPage] = useState<History>({ chats: [], cursor: null });
  // A refresh or retry can request the same cursor again.
  const [request, setRequest] = useState<{ cursor: ChatCursor | null }>({
    cursor: null,
  });
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  useEffect(() => {
    function refresh() {
      setRequest({ cursor: null });
    }
    window.addEventListener("chat-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("chat-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    const { cursor } = request;
    const controller = new AbortController();
    async function load() {
      try {
        const query = cursor
          ? new URLSearchParams({ before: cursor.updatedAt, id: cursor.id })
          : "";
        const response = await fetch(`/api/private/chats?${query}`, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15_000),
          ]),
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const data: ChatPage = await response.json();
        if (controller.signal.aborted) return;
        setPage((previous) => {
          if (!cursor && (!previous.loadedOlder || !data.cursor)) return data;
          const ordered = cursor
            ? [...previous.chats, ...data.chats]
            : [...data.chats, ...previous.chats];
          const seen = new Set<string>();
          return {
            chats: ordered.filter(({ id }) => {
              if (seen.has(id)) return false;
              seen.add(id);
              return true;
            }),
            cursor: cursor ? data.cursor : previous.cursor,
            loadedOlder: true,
          };
        });
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }
    void load();
    return () => controller.abort();
  }, [request]);

  if (!page.chats.length && status === "ready") return null;
  const loading = !page.chats.length && status === "loading";
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Recent chats</SidebarGroupLabel>
      <SidebarMenu aria-label="Chat history" aria-busy={loading}>
        {loading &&
          ["w-3/4", "w-1/2", "w-2/3"].map((width) => (
            <SidebarMenuItem
              key={width}
              aria-hidden
              className="flex h-8 items-center gap-2 px-2"
            >
              <Skeleton className="size-4 bg-sidebar-accent" />
              <Skeleton className={`h-3 bg-sidebar-accent ${width}`} />
            </SidebarMenuItem>
          ))}
        {page.chats.map(({ id, title }) => (
          <SidebarMenuItem key={id}>
            <SidebarMenuButton asChild isActive={active === id}>
              <Link
                href={`/dashboard/agent?chat=${encodeURIComponent(id)}`}
                prefetch={intent === id && active !== id}
                onPointerEnter={() => setIntent(id)}
                onFocus={() => setIntent(id)}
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
        {(status === "error" || page.cursor) && (
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              disabled={status === "loading"}
              onClick={() => {
                setStatus("loading");
                setRequest({
                  cursor: status === "error" ? request.cursor : page.cursor,
                });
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
