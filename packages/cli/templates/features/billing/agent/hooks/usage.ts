import { defineHook } from "eve/hooks";
import { meterModelCall } from "@/lib/billing/meter";
import { readQuota, recordUsage } from "@/lib/billing/usage";

// Stops the turn once the month's allowance is used up, checked after every
// recorded spend. The agent's own model calls (replies, compaction summaries,
// retries) are metered by the model in agent/agent.ts, which also charges a
// call cut off by Stop; usage eve reports for anything else, such as a tool's
// own model call, is recorded here.
export default defineHook({
  events: {
    async "usage.recorded"(event, ctx) {
      const principal = ctx.session.auth.initiator;
      if (principal?.principalType !== "user") return;
      const userId = principal.principalId;
      const { usage, owner } = event.data;
      const metered = owner === undefined || !("callId" in owner);
      await meterModelCall({
        record: async () => {
          if (metered) return;
          await recordUsage({
            userId,
            // A stream position never changes, so a redelivered event lands on
            // the same key and is not counted twice.
            sessionId: ctx.session.id,
            streamLine: ctx.position.line,
            streamIndex: ctx.position.index,
            turnId: event.scope?.turnId ?? null,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
          });
        },
        quota: () => readQuota(userId),
        cancel: (reason) => ctx.cancel(reason),
      });
    },
  },
});
