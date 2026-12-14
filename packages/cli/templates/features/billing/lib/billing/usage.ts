import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import type { CallMeter } from "@/lib/billing/meter";
import {
  effectivePlan,
  monthStart,
  QUOTA_EXCEEDED_MESSAGE,
  type Quota,
  quotaFor,
} from "@/lib/billing/entitlement";
import { readSubscription } from "@/lib/billing/subscription";
import { getDb } from "@/lib/db";
import { agentUsage } from "@/lib/db/schema/billing";

// Meters the session's model calls through agent/agent.ts's model. A call's
// row holds its reservation until the provider reports usage.
export function callMeter(userId: string, sessionId: string): CallMeter {
  return {
    async reserve(callKey, charge) {
      await getDb()
        .insert(agentUsage)
        .values({
          userId,
          sessionId,
          usageKey: `call:${callKey}`,
          ...charge,
          settled: false,
        });
    },
    async settle(callKey, charge) {
      await getDb()
        .update(agentUsage)
        .set({ ...charge, settled: true })
        .where(
          and(
            eq(agentUsage.sessionId, sessionId),
            eq(agentUsage.usageKey, `call:${callKey}`),
          ),
        );
    },
  };
}

// Usage eve reports outside the agent's own model calls, such as a tool's.
export async function recordUsage(entry: {
  userId: string;
  sessionId: string;
  streamLine: number;
  streamIndex: number;
  turnId: string | null;
  inputTokens: number;
  outputTokens: number;
}): Promise<void> {
  const { streamLine, streamIndex, ...row } = entry;
  await getDb()
    .insert(agentUsage)
    .values({ ...row, usageKey: `event:${streamLine}:${streamIndex}` })
    // A redelivered usage event must not count twice.
    .onConflictDoNothing({
      target: [agentUsage.sessionId, agentUsage.usageKey],
    });
}

/**
 * Tokens the user has consumed since the start of the current UTC month,
 * counting what in-flight and cut-off model calls hold.
 */
export async function monthlyUsage(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({
      total: sql<number>`coalesce(sum(${agentUsage.inputTokens} + ${agentUsage.outputTokens}), 0)`,
    })
    .from(agentUsage)
    .where(
      and(
        eq(agentUsage.userId, userId),
        gte(agentUsage.createdAt, monthStart()),
      ),
    );
  // sum() of integers comes back as bigint, which the driver returns as text.
  return Number(row?.total ?? 0);
}

export async function readQuota(userId: string): Promise<Quota> {
  const [record, used] = await Promise.all([
    readSubscription(userId),
    monthlyUsage(userId),
  ]);
  return quotaFor(effectivePlan(record), used);
}

/**
 * null when the request may proceed. `plan_required` when the user has no
 * subscription row (send them to /plans); `quota_exceeded` when over the
 * month's tokens.
 */
export async function agentAdmission(userId: string): Promise<{
  code: "plan_required" | "quota_exceeded";
  message: string;
} | null> {
  const [record, used] = await Promise.all([
    readSubscription(userId),
    monthlyUsage(userId),
  ]);
  if (!record) {
    return {
      code: "plan_required",
      message: "Choose a plan at /plans before using the assistant.",
    };
  }
  if (quotaFor(effectivePlan(record), used).exceeded) {
    return { code: "quota_exceeded", message: QUOTA_EXCEEDED_MESSAGE };
  }
  return null;
}
