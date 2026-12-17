import type { ScheduleTiming } from "eve/schedules";
import { CalendarClock } from "lucide-react";
import { scheduleTiming, scheduleTitle } from "@/lib/agent/schedule-display";

export type ApprovalCall = { name: string; input?: unknown };

export function ApprovalDetails({ call }: { call: ApprovalCall }) {
  if (call.input == null) return null;
  if (call.name.startsWith("schedule__tasks__")) {
    // Eve validates the tool input before it emits an approval request.
    const { expression, payload, name } = call.input as {
      name: string;
      expression?: ScheduleTiming;
      payload?: { task: string };
    };
    return (
      <div className="space-y-1.5 rounded-lg bg-muted/60 p-3 wrap-anywhere">
        <div className="flex items-center gap-2 font-medium">
          <CalendarClock className="size-4 shrink-0" />
          {scheduleTitle(name)}
        </div>
        {expression && <p>{scheduleTiming(expression)}</p>}
        {payload && <p className="whitespace-pre-wrap">{payload.task}</p>}
        {call.name.endsWith("__create") && (
          <p className="text-xs text-muted-foreground">
            Each run starts a new chat and counts toward your usage.
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs font-medium wrap-anywhere">{call.name}</p>
      <pre className="max-h-52 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap wrap-anywhere">
        {JSON.stringify(call.input, null, 2)}
      </pre>
    </div>
  );
}
