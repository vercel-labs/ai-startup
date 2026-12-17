import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { mergeEnv } from "../src/setup/environment.ts";
import { run } from "../src/setup/process.ts";
import { lockSetup, Progress } from "../src/setup/progress.ts";

test("exclusive setup lock, stale owner recovery, checkpoint identity and corruption", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "setup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const release = lockSetup(dir);
  assert.throws(() => lockSetup(dir), /Another setup/);
  release();
  const folder = join(dir, ".vercel/ai-startup");
  mkdirSync(join(folder, "lock"));
  writeFileSync(join(folder, "lock", "2147483646"), "");
  const unlock = lockSetup(dir);
  const state = new Progress(dir);
  state.bind({ projectId: "a", orgId: "x" });
  state.start("neon");
  const resumed = new Progress(dir);
  assert.deepEqual(resumed.data.pending, ["neon"]);
  assert.throws(() => resumed.bind({ projectId: "b", orgId: "x" }), /changed/);
  resumed.record("neon", "already");
  assert.deepEqual(new Progress(dir).data.pending, []);
  writeFileSync(join(folder, "progress.json"), "{");
  assert.throws(() => new Progress(dir), /Cannot read/);
  unlock();
});

test("environment merge preserves local overrides and multiline values, drops stale provider settings", () => {
  const old =
    'export BETTER_AUTH_SECRET="keep"\nAPP_DATABASE_URL=local\nCUSTOM="multi\nline"\nDATABASE_URL_UNPOOLED=stale\nVERCEL_OIDC_TOKEN=expired\n';
  const incoming =
    'BETTER_AUTH_SECRET="replace"\nAPP_DATABASE_URL_UNPOOLED=wrong\nDATABASE_URL=updated\n';
  const next = parseEnv(mergeEnv(old, incoming));
  assert.equal(next.BETTER_AUTH_SECRET, "keep");
  assert.equal(next.CUSTOM, "multi\nline");
  assert.equal(next.DATABASE_URL, "updated");
  assert.equal(next.APP_DATABASE_URL, "local");
  for (const key of [
    "DATABASE_URL_UNPOOLED",
    "APP_DATABASE_URL_UNPOOLED",
    "VERCEL_OIDC_TOKEN",
  ])
    assert.equal(next[key], undefined);
  assert.throws(() => mergeEnv(old, ""));
});

test("timeout is distinct from a user cancellation", async () => {
  const result = await run(
    process.execPath,
    ["-e", "setInterval(()=>{},5000)"],
    { cwd: tmpdir(), timeoutMs: 200 },
  );
  assert.equal(result.code, 124);
  assert.equal(result.cancelled, false);
});
