import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import type { Db } from "@/lib/db";
import type { CallMeter } from "./meter";
import { reserveUsage } from "./reservation.ts";

// For pre-reservation development databases only. Keep this definition out
// of the migration schema. Actual Eve events use nonnegative stream positions.
const usage = pgTable("agent_usage", {
  sessionId: text("session_id").notNull(),
  streamLine: integer("stream_line").notNull(),
  streamIndex: integer("stream_index").notNull(),
  turnId: text("turn_id"),
  userId: text("user_id").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
});

function position(callKey: string) {
  const hash = createHash("sha256").update(callKey).digest();
  return {
    streamLine: hash.readInt32BE(0) | -2147483648,
    streamIndex: hash.readInt32BE(4),
  };
}

export function legacyCallMeter(
  db: Db,
  userId: string,
  sessionId: string,
): CallMeter {
  return {
    async reserve(key, charge) {
      // A collision must reject the call, never reuse a previous charge.
      await reserveUsage(db, userId, sessionId, position(key), charge);
    },
    async settle(key, charge) {
      const { streamLine, streamIndex } = position(key);
      await db
        .update(usage)
        .set(charge)
        .where(
          and(
            eq(usage.userId, userId),
            eq(usage.sessionId, sessionId),
            eq(usage.streamLine, streamLine),
            eq(usage.streamIndex, streamIndex),
          ),
        );
    },
  };
}

export async function recordLegacyUsage(
  db: Db,
  entry: typeof usage.$inferInsert,
) {
  await db
    .insert(usage)
    .values(entry)
    .onConflictDoNothing({
      target: [usage.sessionId, usage.streamLine, usage.streamIndex],
    });
}
