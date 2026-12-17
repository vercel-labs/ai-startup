import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { IntegrationIcon } from "@/components/integration-icon";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { integrations } from "@/lib/integrations";

export const metadata: Metadata = {
  title: "Product",
  description:
    "Connect your apps and ask one AI agent to find answers, summarize changes, and help you follow up.",
};

const questions: Record<string, string> = {
  github: "Which pull requests are waiting for my review?",
  notion: "Find our launch plan and summarize the open questions.",
  vercel: "What changed in our latest production deployment?",
  google: "Which emails from this week still need a reply?",
};

export default function ProductPage() {
  const apps = Object.entries(integrations);
  return (
    <div className="mx-auto max-w-4xl space-y-16 py-6 text-center sm:space-y-20">
      <header className="flex flex-col items-center gap-6">
        <h1 className="text-5xl font-medium tracking-[-0.06em] text-balance sm:text-7xl">
          Ask once.{" "}
          <span className="block text-muted-foreground">
            Search across your apps.
          </span>
        </h1>
        <p className="max-w-xl text-lg leading-7 text-muted-foreground">
          Your AI agent brings project notes, tickets, and updates into one
          conversation. Ask what changed this week, then follow up on the
          details.
        </p>
        <Button asChild className="h-10 rounded-full px-5">
          <Link href="/sign-up">
            Get started <ArrowRightIcon aria-hidden="true" />
          </Link>
        </Button>
      </header>
      {apps.length > 0 && (
        <section aria-labelledby="examples" className="space-y-6">
          <h2
            id="examples"
            className="text-2xl font-medium tracking-tight sm:text-3xl"
          >
            What could you ask?
          </h2>
          <Tabs defaultValue={apps[0][0]} className="items-center gap-5">
            <TabsList
              aria-label="Example questions by app"
              className="h-auto max-w-full flex-wrap justify-center gap-2 bg-transparent"
            >
              {apps.map(([id, app]) => (
                <TabsTrigger
                  key={id}
                  value={id}
                  className="h-10 flex-none gap-2 rounded-full px-4 data-active:bg-muted data-active:shadow-none"
                >
                  <IntegrationIcon id={id} className="size-4" />
                  {app.name}
                </TabsTrigger>
              ))}
            </TabsList>
            {apps.map(([id, app]) => (
              <TabsContent
                key={id}
                value={id}
                className="w-full max-w-2xl rounded-2xl bg-muted/50 px-6 py-10"
              >
                <blockquote className="text-xl font-medium tracking-tight text-balance sm:text-2xl">
                  “{questions[id] ?? `What can you help me do in ${app.name}?`}”
                </blockquote>
              </TabsContent>
            ))}
          </Tabs>
        </section>
      )}
      <section
        aria-label="How it works"
        className="grid gap-8 sm:grid-cols-3 sm:text-left"
      >
        <div>
          <h2 className="text-lg font-medium tracking-tight">
            Choose what to connect
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Sign in to the apps you want your agent to use. You decide which
            accounts to connect.
          </p>
        </div>
        <div>
          <h2 className="text-lg font-medium tracking-tight">
            See how it works
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Expand the activity log to see which tools your agent used and
            review any approval requests in chat.
          </p>
        </div>
        <div>
          <h2 className="text-lg font-medium tracking-tight">
            Keep the conversation
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Open a saved chat from the sidebar to ask a follow-up without
            repeating the background.
          </p>
        </div>
      </section>
    </div>
  );
}
