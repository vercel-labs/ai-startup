"use client";

import type { EveMessagePart, EveToolPart } from "eve/react";
import type { ToolUIPart } from "ai";
import type { ScheduleRecord } from "eve/schedules";
import Link from "next/link";
import { scheduleTiming, scheduleTitle } from "@/lib/agent/schedule-display";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  BotIcon,
  CalendarClockIcon,
  GlobeIcon,
  PaperclipIcon,
  PlugIcon,
  WrenchIcon,
} from "lucide-react";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
} from "@/components/ai-elements/chain-of-thought";
import { Loader } from "@/components/ai-elements/loader";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool";
import { IntegrationIcon } from "@/components/integration-icon";
import { isWebTool } from "@/lib/agent/web";
import { WebActivity } from "@/components/web-activity";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
// Resolve the service from the same catalog used on the integrations page.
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

function connectorId(part: EveToolPart) {
  const name = part.name.split("__", 1)[0];
  return isIntegrationId(name) ? name : undefined;
}

const scheduleActions: Record<string, string> = {
  create: "Create schedule",
  list: "List schedules",
  get: "Read schedule",
  enable: "Resume schedule",
  disable: "Pause schedule",
  update: "Update schedule",
  invoke: "Run schedule",
  delete: "Delete schedule",
};

function toolPresentation(part: EveToolPart) {
  // Connection calls are named `<connection>__<tool>` on the stream.
  const name = part.name;
  if (name.startsWith("schedule__tasks__")) {
    const operation = name.slice("schedule__tasks__".length);
    const action = scheduleActions[operation] ?? "Schedule";
    return { action, label: action, connection: undefined, kind: part.kind };
  }
  const separator = name.indexOf("__");
  const connection =
    separator > 0 ? name.slice(0, separator) : connectorId(part);
  const action = sentenceCase(separator > 0 ? name.slice(separator + 2) : name);
  const label =
    connection && isIntegrationId(connection)
      ? integrations[connection].name
      : (connection ?? part.label ?? action);
  return { action, connection, label, kind: part.kind };
}

// Check raw values so a collapsed feed never serializes large results.
function hasContent(value: unknown) {
  if (value == null) return false;
  if (typeof value === "string")
    return !/^(?:\s*|\{\s*\}|\[\s*\])$/.test(value.trim());
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

function toolDetails(part: EveToolPart) {
  const input = part.state === "streaming" ? part.inputText : part.input;
  const output = part.state === "completed" ? part.output : undefined;
  const error = part.state === "failed" ? part.error?.message : undefined;
  if (![input, output, error].some(hasContent)) return null;
  return { input, output, error };
}

function payload(value: unknown) {
  if (!hasContent(value)) return undefined;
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
  const details = toolDetails(part);
  const input = payload(details?.input);
  const { state, status } = TOOL_STATE[part.state];
  const connector = connectorId(part);
  const Icon = part.name.startsWith("schedule__")
    ? CalendarClockIcon
    : part.name.startsWith("web_")
      ? GlobeIcon
      : connection
        ? PlugIcon
        : kind === "agent"
          ? BotIcon
          : kind === "skill"
            ? BookOpenIcon
            : WrenchIcon;

  return (
    <Tool className="mb-0">
      <ToolHeader
        expandable={Boolean(details)}
        type={`tool-${part.name}`}
        state={state}
        status={status}
        // The service leads, because which account was reached is the part
        // worth reading at a glance; the operation is the qualifier.
        title={connection ? `${label} · ${action}` : label}
        icon={
          connector ? (
            <IntegrationIcon id={connector} className="size-4" />
          ) : (
            <Icon className="size-4 text-muted-foreground" />
          )
        }
      />
      {details && (
        <ToolContent>
          {input && <ToolInput input={input} />}
          <ToolOutput
            output={payload(details.output)}
            errorText={payload(details.error)}
          />
        </ToolContent>
      )}
    </Tool>
  );
}

function latestStatus(tools: EveToolPart[], busy: boolean) {
  const waiting = tools.find(
    (part) => part.state === "approval" || part.state === "blocked",
  );
  if (waiting)
    return waiting.state === "approval"
      ? "Needs your approval"
      : "Waiting for input";
  const running = tools.findLast((part) =>
    ["running", "streaming", "requested"].includes(part.state),
  );
  if (busy && running) {
    const { action, connection, label } = toolPresentation(running);
    return connection ? `${label} · ${action}` : label;
  }
  if (busy) return tools.length ? "Reviewing results…" : "Working…";
  if (tools.length === 1) {
    const part = tools[0];
    const { label, action, connection } = toolPresentation(part);
    const outcome = part.state === "rejected" ? "denied" : part.state;
    return `${connection ? label + " · " + action : label} · ${outcome}`;
  }
  const counts = new Map<string, number>();
  for (const part of tools) {
    const status =
      part.state === "completed"
        ? "completed"
        : part.state === "failed"
          ? "failed"
          : part.state === "rejected"
            ? "denied"
            : part.state === "cancelled"
              ? "cancelled"
              : "unfinished";
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  const outcomes = [...counts].map(([state, count]) => `${count} ${state}`);
  return `${tools.length} tool calls · ${outcomes.join(", ")}`;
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
  const details = parts.filter(isActivityTool);
  if (!working && !details.length) return null;
  const web = details.filter(isWebTool);
  if (!web.length)
    return <ToolFeed details={details} working={working} latest={latest} />;
  const other = details.filter((part) => !isWebTool(part));
  return (
    <>
      <WebActivity tools={web} />
      {other.length > 0 && (
        <ToolFeed
          details={other}
          working={working && latest?.type === "tool" && !isWebTool(latest)}
          latest={latest}
        />
      )}
    </>
  );
}

function ToolFeed({
  details,
  working,
  latest,
}: {
  details: EveToolPart[];
  working: boolean;
  latest?: EveMessagePart;
}) {
  // Keep the active provider visible even while the tool details are folded.
  const connectors = working
    ? latest?.type === "tool"
      ? [connectorId(latest)]
      : []
    : [...new Set(details.map(connectorId))];
  const brands = connectors.filter((id) => id !== undefined);
  const icon =
    brands.length > 0 ? (
      <span className="flex shrink-0 items-center gap-1.5 text-foreground">
        {brands.map((id) => (
          <span key={id} title={integrations[id].name}>
            <IntegrationIcon id={id} className="size-4" />
          </span>
        ))}
        {working && <Loader />}
      </span>
    ) : working ? (
      <Loader />
    ) : details.some((part) => part.name.startsWith("schedule__")) ? (
      <CalendarClockIcon className="size-4" />
    ) : (
      <WrenchIcon className="size-4" />
    );
  const status = (
    <span aria-live="polite" className="line-clamp-1">
      {latestStatus(details, working)}
    </span>
  );
  if (!details.some(toolDetails)) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon}
        {status}
      </div>
    );
  }

  return (
    <ChainOfThought className="max-w-none space-y-2">
      <ChainOfThoughtHeader
        aria-label="Show work details"
        icon={icon}
        className="text-xs"
      >
        {status}
      </ChainOfThoughtHeader>
      <ChainOfThoughtContent className="flex flex-col gap-2">
        {details.map((part) => (
          <ToolActivity key={part.callId} part={part} />
        ))}
      </ChainOfThoughtContent>
    </ChainOfThought>
  );
}

export function ScheduleReceipt({ part }: { part: EveToolPart }) {
  if (part.name !== "schedule__tasks__create" || part.state !== "completed")
    return null;
  const schedule = part.output as ScheduleRecord | undefined;
  if (!schedule?.name || !schedule.expression) return null;
  return (
    <Link
      href="/dashboard/schedules"
      className="flex items-center gap-3 rounded-xl border p-3 hover:bg-muted/50"
    >
      <CalendarClockIcon className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span className="block font-medium">
          {scheduleTitle(schedule.displayName ?? schedule.name)}
        </span>
        <span className="text-xs text-muted-foreground">
          {scheduleTiming(schedule.expression)}
        </span>
      </span>
      <span className="text-xs">View schedules</span>
      <ArrowUpRightIcon className="size-4 shrink-0" />
    </Link>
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
