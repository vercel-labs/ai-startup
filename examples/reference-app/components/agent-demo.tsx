"use client";

import { CheckIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";
import { IntegrationIcon } from "@/components/integration-icon";
import { Button } from "@/components/ui/button";

const examples = [
  {
    label: "Launch check",
    question: "Are we ready to launch the new dashboard?",
    activity: [
      { app: "Notion", action: "Read the launch checklist" },
      { app: "GitHub", action: "Checked open issues and pull requests" },
      { app: "Vercel", action: "Verified the preview deployment" },
    ],
    title: "One blocker before launch",
    findings: [
      ["Design approved", "the final layout on Monday."],
      ["PR #142", "fixes mobile filters and still needs a review."],
      ["All 12 checks passed", "on the latest preview build."],
    ],
    next: "Ask Maya to review #142 before shipping.",
  },
  {
    label: "Weekly update",
    question: "What did we ship this week?",
    activity: [
      { app: "GitHub", action: "Reviewed this week’s merged changes" },
      { app: "Vercel", action: "Matched changes to production builds" },
      { app: "Notion", action: "Checked the release notes" },
    ],
    title: "Two updates went live",
    findings: [
      ["Saved filters", "went live on the dashboard on Monday."],
      ["CSV export", "shipped for custom reports on Thursday."],
      ["Scheduled reports", "are still in preview pending feedback."],
    ],
    next: "Add CSV export to the release notes.",
  },
  {
    label: "Meeting prep",
    question: "What should I bring up in the design review?",
    activity: [
      { app: "Google", action: "Read the design review email thread" },
      { app: "Notion", action: "Found last week’s meeting notes" },
      { app: "GitHub", action: "Checked the prototype feedback" },
    ],
    title: "Three decisions for the team",
    findings: [
      ["Where", "should saved views live in the sidebar?"],
      ["How", "should filters open on mobile?"],
      ["Which columns", "should exports include by default?"],
    ],
    next: "Bring the two sidebar mockups for a side-by-side review.",
  },
];

export function AgentDemo() {
  const [example, setExample] = useState(examples[0]);
  const [replay, setReplay] = useState(0);

  return (
    <section aria-label="Agent demo with sample data">
      <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-3">
        <p aria-live="polite" className="font-mono text-sm">
          {example.question}
        </p>
        <Button
          type="button"
          size="icon-sm"
          className="cursor-pointer rounded-full motion-reduce:hidden"
          aria-label="Replay example"
          title="Replay example"
          onClick={() => setReplay(replay + 1)}
        >
          <RotateCcwIcon aria-hidden="true" />
        </Button>
      </div>
      <div className="-mx-2 mt-2 flex flex-wrap justify-center gap-1.5">
        {examples.map((item) => (
          <button
            type="button"
            key={item.label}
            aria-pressed={item === example}
            onClick={() => setExample(item)}
            className="cursor-pointer rounded-full border px-1.5 py-1 text-xs text-muted-foreground min-[380px]:px-2.5 max-[380px]:text-[11px] transition-colors hover:border-foreground/40 hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        key={example.label + replay}
        className="mt-7 grid gap-5 md:grid-cols-2 md:gap-4"
      >
        <div className="flex flex-col gap-3">
          <h2 className="font-mono text-xs">agent activity</h2>
          <ol className="flex flex-1 flex-col justify-center gap-6 rounded-md border p-5 sm:p-7">
            {example.activity.map(({ app, action }, index) => (
              <li
                key={app}
                className="flex items-center gap-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300 motion-safe:fill-mode-both"
                style={{ animationDelay: `${index * 250}ms` }}
              >
                <IntegrationIcon id={app.toLowerCase()} className="size-5" />
                <div className="flex-1 text-sm">
                  <p className="font-medium">{app}</p>
                  <p className="mt-0.5 text-muted-foreground">{action}</p>
                </div>
                <CheckIcon
                  className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="font-mono text-xs">sample response</h2>
          <div className="flex flex-1 items-center rounded-md border p-5 sm:p-7">
            <div
              className="space-y-4 text-sm leading-relaxed motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300 motion-safe:fill-mode-both"
              style={{ animationDelay: "750ms" }}
            >
              <h3 className="text-lg font-semibold tracking-tight">
                {example.title}
              </h3>
              <ul className="space-y-2 text-muted-foreground">
                {example.findings.map(([label, detail]) => (
                  <li key={label}>
                    <span className="font-medium text-foreground">
                      {label}{" "}
                    </span>
                    {detail}
                  </li>
                ))}
              </ul>
              <p className="border-t pt-4">{example.next}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
