import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import definition from "../agent/agent.ts";

const agent = definition.default ?? definition;

const usage = (window) => ({
  total: window,
  window: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...window,
  },
});

test("the assistant uses the selected model and one per-session cost ceiling", () => {
  if (existsSync(new URL("../lib/billing/model.ts", import.meta.url))) {
    assert.ok(agent.model && typeof agent.model === "object");
  } else {
    assert.equal(typeof agent.model, "string");
  }
  assert.equal(agent.defaultTools, undefined);
  // The only budget the starter owns. Crossing it pauses the session rather
  // than hard-stopping it, so it is a checkpoint, not a guaranteed spending cap.
  assert.deepEqual(Object.keys(agent.limits), ["sessionUsage"]);
  const reached = agent.limits.sessionUsage;
  assert.equal(reached(usage({ costUsd: 9.99 })), false);
  assert.equal(reached(usage({ costUsd: 10 })), true);
  // Gateway models without a reported cost still stop at eve's default
  // window of new input tokens.
  assert.equal(reached(usage({})), false);
  assert.equal(
    reached(usage({ inputTokens: 40_000_000, cacheReadTokens: 0 })),
    true,
  );
  assert.equal(
    reached(usage({ inputTokens: 40_000_000, cacheReadTokens: 1 })),
    false,
  );
});
