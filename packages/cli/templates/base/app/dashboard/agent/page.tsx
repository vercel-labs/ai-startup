import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AgentChat } from "@/components/agent-chat";
import { SiteHeader } from "@/components/site-header";
import { getAuth } from "@/lib/auth";

export const metadata: Metadata = { title: "Assistant" };

export default async function AgentPage() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  return (
    <>
      <SiteHeader title="Assistant" />
      {/* The sidebar shell only sets a minimum height, so the transcript would
          grow the page instead of scrolling. A definite height keeps the
          composer in view; md subtracts the inset variant's 0.5rem margins. */}
      <div className="flex h-[calc(100svh-var(--header-height))] min-h-0 flex-col p-4 md:h-[calc(100svh-var(--header-height)-1rem)] md:p-6">
        <AgentChat
          key={session.user.id}
          expandable
          className="min-h-0 flex-1"
        />
      </div>
    </>
  );
}
