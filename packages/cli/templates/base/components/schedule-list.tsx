"use client";

import type { ScheduleRecord } from "eve/schedules";
import {
  ArrowUpRight,
  CalendarClock,
  CalendarPlus,
  Pause,
  Play,
  RefreshCw,
  Repeat2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  loadSchedules,
  schedulePath,
  useScheduleCache,
} from "@/components/schedule-cache";
import { Button } from "@/components/ui/button";
import {
  scheduleExamples,
  scheduleTiming,
  scheduleTitle,
} from "@/lib/agent/schedule-display";
import { cn } from "@/lib/utils";

type Action = "enable" | "disable" | "invoke" | "delete";

const stateLabels = {
  active: "Active",
  inactive: "Paused",
  completed: "Completed",
};

export function ScheduleList() {
  const { page, mutate, loadFailed } = useScheduleCache();
  const [refreshing, setRefreshing] = useState(false);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<string>();

  // Hosted invocation is queued. Give the new chat time to reach the
  // conversation index even when the user stays in this tab.
  useEffect(() => {
    if (!notice) return;
    const timers = [3000, 10000].map((delay) =>
      window.setTimeout(
        () => window.dispatchEvent(new Event("chat-updated")),
        delay,
      ),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [notice]);

  async function reload(cursor?: string) {
    setConfirm(undefined);
    setActionError("");
    setNotice("");
    setRefreshing(true);
    window.dispatchEvent(new Event("chat-updated"));
    try {
      if (cursor && page) {
        await mutate(
          async () => {
            const next = await loadSchedules(cursor);
            return next && { ...next, data: [...page.data, ...next.data] };
          },
          { revalidate: false },
        );
      } else {
        await mutate();
      }
    } catch {
      setActionError("Couldn’t load schedules. Refresh to try again.");
    } finally {
      setRefreshing(false);
    }
  }

  async function change(item: ScheduleRecord, action: Action) {
    if (!page) return;
    setPending(true);
    setActionError("");
    setNotice("");
    try {
      await mutate(
        async () => {
          const response = await fetch(schedulePath, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, name: item.name }),
          });
          if (response.status === 401 || response.status === 403) return null;
          if (!response.ok) throw new Error();
          const result = await response.json();
          if (action === "invoke") {
            setNotice(
              "Run requested. Look for a new conversation in Recent chats.",
            );
            window.dispatchEvent(new Event("chat-updated"));
            return page;
          }
          return {
            ...page,
            data:
              action === "delete"
                ? page.data.filter((row) => row.name !== item.name)
                : page.data.map((row) =>
                    row.name === item.name ? result : row,
                  ),
          };
        },
        { revalidate: false },
      );
    } catch {
      setActionError(
        "Couldn’t confirm that action. Refresh to check your schedules before trying again.",
      );
    } finally {
      setPending(false);
      setConfirm(undefined);
    }
  }

  const error =
    actionError ||
    (loadFailed && "Couldn’t load schedules. Refresh to try again.");
  const loading = page === undefined && !error;
  const disabled = loading || refreshing || pending;
  return (
    <div className="space-y-6" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-2xl font-semibold tracking-tight">
          Your schedules
        </h2>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh schedules"
            disabled={disabled}
            onClick={() => void reload()}
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} />
          </Button>
          <Button asChild>
            <Link href="/dashboard/agent?preset=schedule">
              <CalendarPlus />
              New schedule
            </Link>
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Describe a task and when to run it in chat. Each run starts a
        conversation in Recent chats.
      </p>
      {process.env.NODE_ENV === "development" && (
        <p className="rounded-lg bg-muted p-3 text-xs">
          In local Eve development, schedules reset on restart. Use Run now to
          test them.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {page?.data.length ? (
        <ul className="divide-y rounded-xl border">
          {page.data.map((item) => {
            const title = scheduleTitle(item.displayName ?? item.name);
            const active = item.state === "active";
            const Icon =
              item.expression.type === "single" ? CalendarClock : Repeat2;
            return (
              <li
                key={item.name}
                aria-label={title}
                className="flex flex-wrap items-center gap-4 p-4"
              >
                <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
                  <span className="rounded-lg bg-muted p-2">
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-medium wrap-anywhere">
                        {title}
                      </h3>
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            active ? "bg-emerald-500" : "bg-muted-foreground",
                          )}
                        />
                        {stateLabels[item.state]}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground wrap-anywhere">
                      {scheduleTiming(item.expression)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {confirm === item.name ? (
                    <>
                      <span className="text-xs">Delete schedule?</span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => setConfirm(undefined)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={disabled}
                        onClick={() => void change(item, "delete")}
                      >
                        Delete
                      </Button>
                    </>
                  ) : (
                    <>
                      {item.state !== "completed" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={disabled}
                            onClick={() => void change(item, "invoke")}
                          >
                            Run now
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disabled}
                            onClick={() =>
                              void change(item, active ? "disable" : "enable")
                            }
                          >
                            {active ? <Pause /> : <Play />}
                            {active ? "Pause" : "Resume"}
                          </Button>
                        </>
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Delete ${title}`}
                        disabled={disabled}
                        onClick={() => setConfirm(item.name)}
                      >
                        <Trash2 />
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        page && (
          <div className="rounded-xl border p-5 sm:p-8">
            <CalendarClock className="mb-4 size-6 text-muted-foreground" />
            <h3 className="font-medium">No schedules yet</h3>
            <p className="mt-1 mb-5 text-sm text-muted-foreground">
              Choose an example to edit in chat before you send it.
            </p>
            <div className="divide-y">
              {Object.entries(scheduleExamples).map(([key, example]) => (
                <Link
                  key={key}
                  className="group flex items-center justify-between gap-4 py-4"
                  href={`/dashboard/agent?preset=${key}`}
                >
                  <div>
                    <p className="text-sm font-medium group-hover:underline">
                      {example.title}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {example.prompt}
                    </p>
                  </div>
                  <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              ))}
            </div>
          </div>
        )
      )}
      {page?.cursor && (
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => void reload(page.cursor ?? undefined)}
        >
          Load more
        </Button>
      )}
    </div>
  );
}
