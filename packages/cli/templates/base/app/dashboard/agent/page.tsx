import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AgentChat } from "@/components/agent-chat";
import { SiteHeader } from "@/components/site-header";
import { scheduleExamples } from "@/lib/agent/schedule-display";
import { getAuth } from "@/lib/auth";
import { envSchema } from "@/lib/env";

export const metadata: Metadata = { title: "Assistant" };

export default async function AgentPage({
  searchParams,
}: PageProps<"/dashboard/agent">) {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const { chat, preset, skill } = await searchParams;
  const example =
    typeof preset === "string" && Object.hasOwn(scheduleExamples, preset)
      ? scheduleExamples[preset as keyof typeof scheduleExamples]
      : undefined;
  const sessionId =
    typeof chat === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(chat)
      ? chat
      : undefined;

  // Skill links only prefill a new composer. The user can edit it before sending.
  const skillName =
    !sessionId &&
    !preset &&
    typeof skill === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(skill)
      ? skill
      : undefined;

  return (
    <>
      <SiteHeader title="Assistant" />
      {/* The sidebar shell only sets a minimum height, so the transcript would
          grow the page instead of scrolling. A definite height keeps the
          composer in view; md subtracts the inset variant's 0.5rem margins. */}
      <div className="flex h-[calc(100svh-var(--header-height))] min-h-0 flex-col p-4 md:h-[calc(100svh-var(--header-height)-1rem)] md:p-6">
        <AgentChat
          key={JSON.stringify([session.user.id, sessionId, preset, skillName])}
          accountId={session.user.id}
          billing={Object.hasOwn(envSchema.shape, "STRIPE_SECRET_KEY")}
          sessionId={sessionId}
          initialDraft={
            sessionId
              ? undefined
              : skillName
                ? `Use the ${skillName} skill. `
                : example?.prompt
          }
          scheduling={!sessionId && (preset === "schedule" || Boolean(example))}
          expandable
          className="min-h-0 flex-1"
        />
      </div>
    </>
  );
}
