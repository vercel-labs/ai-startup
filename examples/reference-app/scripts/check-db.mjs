// Run with tsx for the app's TypeScript schema. Only inspect metadata, never
// select user rows or run DDL. The CLI relies on the exit codes below.
import { setTimeout as wait } from "node:timers/promises";
import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import pg from "pg";
import "./drizzle-neon.mjs";
import * as schema from "../lib/db/schema/index.ts";
import { getEnv } from "../lib/env.ts";

const expected = Object.values(schema)
  .filter((table) => is(table, Table))
  .flatMap((table) =>
    Object.values(getTableColumns(table)).map(
      (column) => `${getTableName(table)}.${column.name}`,
    ),
  );
if (!expected.length) throw new Error("No application tables found.");
const env = getEnv();
const connectionString = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
async function check() {
  const client = new pg.Client({
    connectionString,
    options: "-c default_transaction_read_only=on",
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  client.on("error", () => {}); // connect/query report the failure without printing credentials.
  try {
    await client.connect();
    const { rows } = await client.query(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'",
    );
    const found = new Set(
      rows.map((row) => `${row.table_name}.${row.column_name}`),
    );
    const missing = expected.filter((column) => !found.has(column)).length;
    if (!missing) {
      console.log("Database ready. All expected columns are present.");
      return 0;
    }
    console.log(`Database reachable. Missing ${missing} application columns.`);
    return missing === expected.length ? 3 : 4;
  } finally {
    await client.end().catch(() => {});
  }
}

for (let attempt = 0; ; attempt++) {
  try {
    process.exitCode = await check();
    break;
  } catch (error) {
    const temporary =
      [
        "57P03",
        "53300",
        "08001",
        "08006",
        "ETIMEDOUT",
        "ECONNRESET",
        "ECONNREFUSED",
        "EAI_AGAIN",
        "ENOTFOUND",
      ].includes(error?.code) || /timeout/i.test(error?.message);
    if (temporary && attempt < 3) {
      if (!attempt) console.error("Waiting for the development database…");
      await wait(1000 * 2 ** attempt);
      continue;
    }
    console.error(
      error?.code === "28P01"
        ? "Database sign-in failed. Refresh the development environment."
        : "Cannot reach the development database. Check its connection and retry.",
    );
    process.exitCode = 75;
    break;
  }
}
