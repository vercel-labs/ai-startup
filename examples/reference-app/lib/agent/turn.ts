type StreamEvent = {
  readonly type: string;
  readonly data?: unknown;
  readonly scope?: { readonly turnId?: string };
};

// eve settles a turn as cancelled both when the user presses Stop and when an
// app hook calls `ctx.cancel()`, such as the usage meter at the month's limit.
// Stop reaches eve as a control delivery, which the settled event names as
// `cause: { deliveryId }`. A hook's cancel carries no delivery: eve 1.10.0 sends
// no `cause` at all, though its docs promise `{ hook }`, so any cancel that is
// not a delivery is the app's.
export function appStopReason(
  events: readonly StreamEvent[],
  turnId: string,
): "quota" | "check-quota" | "unknown" | undefined {
  const settled = events.findLast(
    (event) =>
      event.type === "turn.settled" &&
      isRecord(event.data) &&
      event.data.turnId === turnId,
  );
  if (!settled || !isRecord(settled.data)) return;
  const { outcome, cause } = settled.data;
  if (outcome !== "cancelled" || (isRecord(cause) && "deliveryId" in cause))
    return;
  if (isRecord(cause)) return cause.hook === "usage" ? "quota" : "unknown";

  // A cause-less cancellation can be the meter only if this turn spent
  // tokens. Confirm against billing before attributing it to the limit.
  return events.some(
    (event) =>
      event.type === "usage.recorded" && event.scope?.turnId === turnId,
  )
    ? "check-quota"
    : "unknown";
}

export async function quotaExceeded(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch("/api/billing/quota", {
      cache: "no-store",
      signal,
    });
    return response.ok && (await response.json()).exceeded === true;
  } catch {
    return false;
  }
}

// The app clamps every model call's output (lib/billing/meter.ts), and a call
// that reaches the cap settles with finish reason `length`. eve 1.10.0 then
// asks the model to continue, up to three more calls in a row
// (kernel/after-model.js), so a reply ends mid-sentence only when the turn's
// last call still hit the cap.
export function cutShort(
  events: readonly StreamEvent[],
  turnId: string,
): boolean {
  const settled = events.findLast(
    (event) => event.type === "model.settled" && event.scope?.turnId === turnId,
  );
  return isRecord(settled?.data) && settled.data.finishReason === "length";
}

type ChatMessage = {
  readonly id: string;
  readonly role: string;
  readonly metadata?: { readonly status?: string };
  readonly parts: readonly { readonly type: string; readonly text?: string }[];
};

// eve keeps a message it could not deliver in the conversation, marked failed:
// one the channel refused outright, such as at the month's usage limit, or one
// it accepted but settled without reading. The transcript keeps it, marked as
// not sent, with the text to send again. A message sent again leaves the
// transcript, so its retry is the only copy.
export function transcriptMessages<T extends ChatMessage>(
  messages: readonly T[],
  resent: ReadonlySet<string>,
): T[] {
  return messages.filter((message) => !resent.has(message.id));
}

export function unsentText(message: ChatMessage): string | undefined {
  if (message.role !== "user" || message.metadata?.status !== "failed") {
    return undefined;
  }
  return message.parts
    .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
    .join("\n\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
