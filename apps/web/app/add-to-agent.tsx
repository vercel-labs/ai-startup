"use client";

import { Check, Copy } from "lucide-react";
import styles from "./hero.module.css";
import { useCopy } from "./use-copy";

const agentPrompt =
  "Help me build an AI product with ai-startup. Ask what I want to build, whether it’s a customer-facing SaaS or an internal agent platform, and which apps it should connect to. Install the coding-agent skill with `npx skills add vercel-labs/ai-startup`, then use `npx ai-startup` to scaffold and customize the project for me.";

const labels = {
  idle: "Add to your agent",
  copied: "Paste to your agent",
  error: "Try again",
};

// Adapted from vercel-labs/agent-browser's landing/product-actions.tsx.
export function AddToAgent() {
  const { status, copy } = useCopy(agentPrompt);

  return (
    <>
      <button
        type="button"
        onClick={copy}
        className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-3 rounded-full border border-transparent bg-primary pr-3.5 pl-2 text-[15px] font-medium whitespace-nowrap text-primary-foreground transition-opacity select-none hover:opacity-80"
      >
        <span aria-hidden="true" className="flex shrink-0 -space-x-2">
          {[styles.claude, styles.openai, styles.cursor].map((mark) => (
            <span
              key={mark}
              className="grid size-7 place-items-center rounded-full border border-primary-foreground/30 bg-primary"
            >
              <span className={mark} />
            </span>
          ))}
        </span>
        <span className="grid place-items-center">
          {Object.values(labels).map((label) => (
            <span
              key={label}
              aria-hidden="true"
              className="invisible col-start-1 row-start-1"
            >
              {label}
            </span>
          ))}
          <span className="col-start-1 row-start-1">{labels[status]}</span>
        </span>
        {status === "copied" ? (
          <Check aria-hidden="true" className="size-4" />
        ) : (
          <Copy aria-hidden="true" className="size-4 opacity-70" />
        )}
      </button>
      <span role="status" className="sr-only">
        {status === "copied" &&
          "Prompt copied. Paste it into your coding agent."}
        {status === "error" && "Could not copy the prompt. Try again."}
      </span>
    </>
  );
}
