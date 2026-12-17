import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { neonClient } from "../lib/db/neon.ts";
import { projects } from "../lib/db/schema/projects.ts";

// This test is opt-in via test:database and requires the development database.
// Driver exceptions can contain connection details; don't print them in test logs.
async function execute(operation) {
  try {
    return await operation();
  } catch {
    throw new Error(
      "Database operation failed; check development connectivity and db:push.",
    );
  }
}

test("Drizzle project insert/read/delete round trip", {
  timeout: 30_000,
}, async () => {
  const connection = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(
    connection,
    "DATABASE_URL must be configured for the live database test",
  );
  const db = drizzle({
    client: neonClient(connection),
    schema: { projects },
  });
  const id = randomUUID();
  const name = `Stage 1.2 smoke ${id}`;
  let inserted = false;
  try {
    const created = await execute(() =>
      db.insert(projects).values({ id, name }).returning(),
    );
    inserted = true;
    assert.equal(created.length, 1);
    assert.equal(created[0]?.id, id);
    assert.equal(created[0]?.name, name);
    assert.ok(created[0]?.createdAt instanceof Date);
    const rows = await execute(() =>
      db.select().from(projects).where(eq(projects.id, id)),
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.name, name);
  } finally {
    if (inserted) {
      await execute(() => db.delete(projects).where(eq(projects.id, id)));
    }
  }
  const remaining = await execute(() =>
    db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)),
  );
  assert.equal(
    remaining.length,
    0,
    "the test must remove only its own temporary row",
  );
});
