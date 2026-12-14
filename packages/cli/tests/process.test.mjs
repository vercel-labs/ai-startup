// Ctrl+C reaches every process in the terminal's foreground group, so a naive
// supervisor dies alongside the one step the user meant to abandon. That is
// the bug this file exists to keep fixed.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("an interrupted interactive child is reported, not fatal to its parent", async () => {
  // `detached` puts the harness in its own process group, which is what lets
  // the signal be delivered the way a terminal delivers it.
  const harness = spawn(
    process.execPath,
    [join(cliRoot, "tests/fixtures/interrupt-child.mjs")],
    { cwd: cliRoot, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );

  let stdout = "";
  harness.stdout.on("data", (chunk) => {
    stdout += chunk;
  });

  // Give the grandchild time to start before signalling the group.
  await new Promise((done) => setTimeout(done, 700));
  process.kill(-harness.pid, "SIGINT");

  const exit = await new Promise((done) =>
    harness.on("exit", (code, signal) => done({ code, signal })),
  );

  assert.equal(exit.signal, null, "the parent was killed by the signal");
  assert.equal(exit.code, 0);

  const result = JSON.parse(stdout.trim());
  assert.equal(result.survived, true);
  assert.equal(
    result.cancelled,
    true,
    "the interrupt was reported as a cancel",
  );
  assert.equal(result.missing, false);
  assert.notEqual(result.code, 0, "an interrupted command did not succeed");
});

test("a command that is simply absent is not mistaken for a cancel", async () => {
  const { run } = await import("../src/setup/process.ts");
  const result = await run("definitely-not-a-real-binary-xyz", [], {
    cwd: cliRoot,
  });
  assert.equal(result.missing, true);
  assert.equal(result.cancelled, false);
});

test("a command that fails on its own is not mistaken for a cancel", async () => {
  const { run } = await import("../src/setup/process.ts");
  const result = await run(process.execPath, ["-e", "process.exit(3)"], {
    cwd: cliRoot,
  });
  assert.equal(result.code, 3);
  assert.equal(result.cancelled, false);
});

// An interactive run hands the terminal to the child, so anything the caller
// wants to read back has to be asked for. A check over the output of a run that
// did not ask is a check that never runs.
test("an interactive run reports nothing unless capture asks for it", async () => {
  const { run } = await import("../src/setup/process.ts");
  const say = "console.log('out'); console.error('err')";

  const silent = await run(process.execPath, ["-e", say], {
    cwd: cliRoot,
    interactive: true,
  });
  assert.equal(silent.code, 0);
  assert.equal(silent.stdout, "");
  assert.equal(silent.stderr, "");

  const teed = await run(process.execPath, ["-e", say], {
    cwd: cliRoot,
    interactive: true,
    capture: true,
  });
  assert.equal(teed.code, 0);
  assert.match(teed.stdout, /out/);
  assert.match(teed.stderr, /err/, "the Vercel CLI reports results on stderr");
});

test("a timeout is not reported as a cancel", async () => {
  const { run } = await import("../src/setup/process.ts");
  const result = await run(
    process.execPath,
    ["-e", "setTimeout(() => {}, 30_000)"],
    { cwd: cliRoot, timeoutMs: 300 },
  );
  assert.notEqual(result.code, 0);
  assert.equal(result.cancelled, false, "a timeout is the tool's decision");
});
