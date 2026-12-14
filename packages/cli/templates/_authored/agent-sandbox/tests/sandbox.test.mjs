import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import sandbox, { environment } from "../agent/sandbox/sandbox.ts";

// `eve build` prepares the exported environment before any session exists,
// so the module must export both it and the selector that opens it.
test("the sandbox exports its environment and a selector", () => {
  assert.equal(typeof environment, "object");
  assert.equal(environment.provider, "default");
  assert.equal(typeof sandbox, "function");
});

// Seed files require the folder form plus `sandbox/workspace/**`. A stray
// second definition would make eve pick one silently.
test("the sandbox is defined once, with no seeded files", async () => {
  const entries = await readdir(new URL("../agent/sandbox/", import.meta.url));
  assert.deepEqual(entries, ["sandbox.ts"]);
});
