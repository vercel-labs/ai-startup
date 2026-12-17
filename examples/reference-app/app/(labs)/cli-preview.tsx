"use client";

import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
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
    <Button
      type="button"
      variant={showCommand ? "outline" : "ghost"}
      size={showCommand ? "default" : "icon"}
      onClick={copy}
      aria-label={showCommand ? `Copy ${command}` : message}
      title={message}
      className={
        showCommand
          ? "h-11 cursor-pointer gap-2 rounded-full px-3.5 font-normal"
          : "cursor-pointer text-muted-foreground"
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
        aria-hidden="true"
        className={showCommand ? "ml-1 text-muted-foreground" : undefined}
      />
      <span role="status" className="sr-only">
        {status !== "idle" && message}
      </span>
    </Button>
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
