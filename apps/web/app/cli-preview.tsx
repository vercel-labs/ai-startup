"use client";

import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { useCopy } from "./use-copy";

export function CopyCommand({
  command,
  showCommand = false,
}: {
  command: string;
  showCommand?: boolean;
}) {
  const { status, copy } = useCopy(command);
  const Icon = { idle: CopyIcon, copied: CheckIcon, error: XIcon }[status];
  const message = {
    idle: "Copy command",
    copied: "Command copied",
    error: "Copy failed. Select the command and copy it manually.",
  }[status];

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={showCommand ? `Copy ${command}` : message}
      title={message}
      className={
        showCommand
          ? "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border bg-background px-3.5 text-sm whitespace-nowrap transition-colors select-none hover:bg-muted dark:border-input dark:bg-input/30 dark:hover:bg-input/50"
          : "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      }
    >
      {showCommand && (
        <>
          <span aria-hidden="true" className="font-mono text-muted-foreground">
            $
          </span>
          <code className="font-mono select-text">{command}</code>
        </>
      )}
      <Icon
        size={16}
        aria-hidden="true"
        className={showCommand ? "ml-1 text-muted-foreground" : undefined}
      />
      <span role="status" className="sr-only">
        {status !== "idle" && message}
      </span>
    </button>
  );
}

export function Command({ command }: { command: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border bg-background p-2.5 text-left font-mono text-xs min-[375px]:text-sm sm:gap-3 sm:pl-4">
      <span
        aria-hidden="true"
        className="py-1.5 leading-5 select-none text-muted-foreground"
      >
        $
      </span>
      <code
        aria-live="polite"
        className="flex-1 py-1.5 leading-5 select-all [overflow-wrap:anywhere]"
      >
        {command.split(/(?<=,)|(?=--)/).map((part) => (
          <span key={part} className="inline-block whitespace-pre-wrap">
            {part}
          </span>
        ))}
      </code>
      <CopyCommand key={command} command={command} />
    </div>
  );
}
