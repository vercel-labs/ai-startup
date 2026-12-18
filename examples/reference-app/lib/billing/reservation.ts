import { sql } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { ENTITLED_STATUSES } from "./entitlement.ts";
import type { CallCharge } from "./meter";
import { paidPlanIds, plans } from "./plans.ts";

const paidLimits = sql.join(
  paidPlanIds.map(
    (id) => sql`WHEN ${id} THEN ${plans[id].monthlyTokens}::bigint`,
  ),
  sql` `,
);

// All user-initiated calls, including scheduled turns, share one ledger.
// Neon runs a batch in a single transaction. Acquire the per-user lock in a
// separate statement so the INSERT sees the previous holder's commit under
// READ COMMITTED. Never hold the lock while waiting for the provider.
export async function reserveUsage(
  db: Db,
  userId: string,
  sessionId: string,
  key: string | { streamLine: number; streamIndex: number },
  charge: CallCharge,
) {
  const legacy = typeof key !== "string";
  const columns = legacy
    ? sql`stream_line, stream_index`
    : sql`usage_key, settled`;
  const values = legacy
    ? sql`${key.streamLine}, ${key.streamIndex}`
    : sql`${key}, false`;
  const [, result] = await db.batch([
    db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`,
    ),
    db.execute(sql`
      INSERT INTO agent_usage
        (session_id, ${columns}, user_id, input_tokens, output_tokens, created_at)
      SELECT ${sessionId}, ${values}, ${userId}, ${charge.inputTokens},
             ${charge.outputTokens}, statement_timestamp()
      FROM subscription
      WHERE user_id = ${userId}
        AND ${charge.inputTokens + charge.outputTokens}::bigint + (
          SELECT coalesce(sum(input_tokens + output_tokens), 0)
          FROM agent_usage
          WHERE user_id = ${userId}
            AND created_at >= date_trunc('month', statement_timestamp(), 'UTC')
        ) <= CASE WHEN status IN ${[...ENTITLED_STATUSES]}
               THEN CASE plan ${paidLimits} ELSE ${plans.free.monthlyTokens}::bigint END
               ELSE ${plans.free.monthlyTokens}::bigint END
      RETURNING 1
    `),
  ]);
  if (result.rows.length !== 1) {
    throw new Error("Insufficient monthly tokens for this model call.");
  }
}
