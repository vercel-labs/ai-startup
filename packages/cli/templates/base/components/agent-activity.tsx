"use client";

import type { EveMessagePart, EveToolPart } from "eve/react";
import type { ToolUIPart } from "ai";
import {
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  PaperclipIcon,
  PlugIcon,
  WrenchIcon,
} from "lucide-react";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
  ChainOfThoughtStep,
} from "@/components/ai-elements/chain-of-thought";
import { Loader } from "@/components/ai-elements/loader";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
// Names only, to title a row with the service the user connected rather than
// eve's connection slug. The URLs and connector UIDs alongside them are public.
import { integrations, isIntegrationId } from "@/lib/integrations";

// A single connection result can be far larger than anything worth putting in
// the DOM, so payload views are capped rather than trusted.
const MAX_PAYLOAD_CHARS = 20_000;

// Task controls and tools whose set opted out of activity (`label: false`)
// are eve's own bookkeeping, not work worth a row.
export function isActivityTool(part: EveMessagePart): part is EveToolPart {
  return part.type === "tool" && part.kind !== "control" && !part.hidden;
}

function sentenceCase(value: string) {
  const spaced = value.replaceAll("_", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function toolPresentation(part: EveToolPart) {
  // Connection calls are named `<connection>__<tool>` on the stream.
  const name = part.name;
  const separator = name.indexOf("__");
  const connection = separator > 0 ? name.slice(0, separator) : undefined;
  const action = sentenceCase(separator > 0 ? name.slice(separator + 2) : name);
  const label =
    connection && isIntegrationId(connection)
      ? integrations[connection].name
      : (connection ?? part.label ?? action);
  return { action, connection, label, kind: part.kind };
}

function payload(value: unknown) {
  if (value === undefined) return undefined;
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  } catch {
    // Tool output is arbitrary, so it can be circular or hold a BigInt.
    text = String(value);
  }
  return text.length > MAX_PAYLOAD_CHARS
    ? `${text.slice(0, MAX_PAYLOAD_CHARS)}\n… truncated`
    : text;
}

// AI Elements draws AI SDK tool states, so each eve call state borrows the
// closest one for its icon and keeps its own word where the two differ.
const TOOL_STATE: Record<
  EveToolPart["state"],
  { state: ToolUIPart["state"]; status?: string }
> = {
  streaming: { state: "input-streaming" },
  requested: { state: "input-available" },
  running: { state: "input-available" },
  blocked: { state: "input-available", status: "Waiting" },
  approval: { state: "approval-requested" },
  completed: { state: "output-available" },
  rejected: { state: "output-denied" },
  failed: { state: "output-error", status: "Failed" },
  cancelled: { state: "output-error", status: "Cancelled" },
};

export function ToolActivity({ part }: { part: EveToolPart }) {
  const { action, connection, label, kind } = toolPresentation(part);
  const input = payload(
    part.state === "streaming" ? part.inputText : part.input,
  );
  const output = part.state === "completed" ? payload(part.output) : undefined;
  const error =
    part.state === "failed" ? payload(part.error?.message) : undefined;
  const { state, status } = TOOL_STATE[part.state];
  const Icon = connection
    ? PlugIcon
    : kind === "agent"
      ? BotIcon
      : kind === "skill"
        ? BookOpenIcon
        : WrenchIcon;

  return (
    <Tool className="mb-0">
      <ToolHeader
        type={`tool-${part.name}`}
        state={state}
        status={status}
        // The service leads, because which account was reached is the part
        // worth reading at a glance; the operation is the qualifier.
        title={connection ? `${label} · ${action}` : label}
        icon={<Icon className="size-4 text-muted-foreground" />}
      />
      <ToolContent>
        {input && <ToolInput input={input} />}
        <ToolOutput output={output} errorText={error} />
      </ToolContent>
    </Tool>
  );
}

function latestStatus(parts: readonly EveMessagePart[], busy: boolean) {
  const latest = parts.findLast(
    (part) =>
      (part.type === "reasoning" && part.text.trim().length > 0) ||
      isActivityTool(part),
  );
  if (busy && latest?.type === "reasoning") {
    return latest.text.trim().split(/\n+/).at(-1) ?? "Working…";
  }
  if (busy && latest?.type === "tool") {
    const { action, connection, label } = toolPresentation(latest);
    return connection ? `${label} · ${action}` : action;
  }
  const tools = parts.filter(isActivityTool).length;
  if (tools > 0)
    return `Completed ${tools} tool ${tools === 1 ? "call" : "calls"}`;
  return busy ? "Working…" : "Work details";
}

export function ActivityFeed({
  busy,
  parts,
}: {
  busy: boolean;
  parts: readonly EveMessagePart[];
}) {
  // Streaming answer text is its own progress signal, so the feed only spins
  // while the newest thing drawn is reasoning or a tool call. A tool the agent
  // reaches for after writing brings the spinner back.
  const latest = parts.findLast((part) =>
    part.type === "text" || part.type === "reasoning"
      ? part.text.trim().length > 0
      : isActivityTool(part),
  );
  const working = busy && latest?.type !== "text";
  const details = parts.filter(
    (part) =>
      (part.type === "reasoning" && part.text.length > 0) ||
      isActivityTool(part),
  );
  const expandable = details.length > 0;
  if (!working && !expandable) return null;

  return (
    <ChainOfThought className="max-w-none space-y-2">
      <ChainOfThoughtHeader
        disabled={!expandable}
        aria-label={expandable ? "Show work details" : undefined}
        icon={working ? <Loader /> : undefined}
        className="text-xs disabled:hover:text-muted-foreground"
      >
        <span aria-live="polite" className="line-clamp-1">
          {latestStatus(parts, working)}
        </span>
      </ChainOfThoughtHeader>
      <ChainOfThoughtContent className="flex flex-col gap-2">
        {details.map((part) => {
          if (part.type === "reasoning")
            return (
              <ChainOfThoughtStep
                key={`reasoning:${part.id ?? part.text}`}
                icon={BrainIcon}
                className="text-xs"
                label={<p className="whitespace-pre-wrap">{part.text}</p>}
              />
            );
          if (part.type === "tool")
            return <ToolActivity key={part.callId} part={part} />;
          return null;
        })}
      </ChainOfThoughtContent>
    </ChainOfThought>
  );
}

export function FileActivity({
  filename,
  mediaType,
}: {
  filename?: string;
  mediaType: string;
}) {
  return (
    <Marker className="text-xs">
      <MarkerIcon>
        <PaperclipIcon />
      </MarkerIcon>
      <MarkerContent>{filename ?? mediaType}</MarkerContent>
    </Marker>
  );
}
