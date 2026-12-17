import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "./index";

const current = { localChats: false, legacyUsage: false };
let schema: Promise<typeof current> | undefined;

// Older development databases predate the chat index and charged usage by
// stream position. Never infer an old schema from a connection or auth error.
export function developmentSchema() {
  if (process.env.NODE_ENV !== "development" || process.env.VERCEL === "1")
    return current;
  schema ??= inspect().catch((error) => {
    schema = undefined;
    throw error;
  });
  return schema;
}

async function inspect() {
  const { rows } = await getDb().execute(sql`
    SELECT to_regclass('public.conversation') IS NULL AS local_chats,
      (SELECT count(*) FILTER (WHERE column_name IN ('stream_line', 'stream_index')) = 2
          AND count(*) FILTER (WHERE column_name IN ('usage_key', 'settled')) = 0
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'agent_usage') AS legacy_usage
  `);
  const row = rows[0];
  if (!row) throw new Error("Unable to check the development database schema.");
  return {
    localChats: row.local_chats === true,
    legacyUsage: row.legacy_usage === true,
  };
}
