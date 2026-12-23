import "server-only";
import { getTableColumns, getTableName, is, sql, Table } from "drizzle-orm";
import { getDb } from "./index";
import * as schema from "./schema";

export async function schemaReadiness() {
  try {
    const { rows } = await getDb().execute(sql`
      SELECT table_name, column_name
      FROM information_schema.columns WHERE table_schema = 'public'
    `);
    const present = new Set(
      rows.map((row) => `${row.table_name}.${row.column_name}`),
    );
    const expected = Object.values(schema)
      .filter((table) => is(table, Table))
      .flatMap((table) =>
        Object.values(getTableColumns(table)).map(
          (column) => `${getTableName(table)}.${column.name}`,
        ),
      );
    return expected.every((column) => present.has(column))
      ? "ready"
      : "missing";
  } catch {
    return "unavailable";
  }
}
