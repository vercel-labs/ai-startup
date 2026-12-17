"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { type appStopReason, quotaExceeded } from "@/lib/agent/turn";

export function QuotaNotice({ stopped = false }: { stopped?: boolean }) {
  return (
    <Card role="status" className="max-w-md gap-4 border p-5 ring-0">
      <div className="space-y-1.5">
        <CardTitle className="font-semibold">
          Monthly token limit reached
        </CardTitle>
        <CardDescription className="text-pretty">
          {stopped && "This reply stopped early. "}
          Upgrade to keep chatting, or wait until your tokens reset on the first
          of next month (UTC).
        </CardDescription>
      </div>
      <Button asChild className="self-start px-4">
        <Link href="/dashboard/billing">Upgrade plan</Link>
      </Button>
    </Card>
  );
}

export function StoppedReply({
  reason,
}: {
  reason: NonNullable<ReturnType<typeof appStopReason>>;
}) {
  const [exceeded, setExceeded] = useState<boolean | undefined>();
  useEffect(() => {
    if (reason !== "check-quota") return;
    const controller = new AbortController();
    void quotaExceeded(controller.signal).then((result) => {
      if (!controller.signal.aborted) setExceeded(result);
    });
    return () => controller.abort();
  }, [reason]);

  const quota = reason === "quota" || (reason === "check-quota" && exceeded);
  if (quota) return <QuotaNotice stopped />;

  return (
    <p role="status" className="text-muted-foreground">
      {reason === "check-quota" && exceeded === undefined
        ? "Checking usage…"
        : "The app stopped this reply before it finished."}
    </p>
  );
}
