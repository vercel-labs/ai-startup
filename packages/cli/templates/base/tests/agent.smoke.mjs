import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { startProductionServer } from "./helpers/production-server.mjs";

// No live credentials or model calls: missing cookies reject before a DB query.
// Explicit process values take precedence over Next's .env.local loading.
process.env.DATABASE_URL =
  "postgresql://offline:offline@db.example.test/reference";
process.env.BETTER_AUTH_SECRET = "offline-smoke-test-key-not-for-production";

const dev = process.env.AGENT_TEST_MODE === "dev";
test(`${dev ? "development" : "production"} Next/EVE integration fails closed without live providers`, async (t) => {
  const origin = await startProductionServer(t, { authOrigin: true, dev });
  const request = (path, options = {}) =>
    fetch(`${origin}${path}`, {
      ...options,
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
  await t.test("health is reachable through Next routing", async () => {
    const response = await request("/eve/v1/health");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, status: "ready" });
    assert.equal(response.headers.get("cache-control"), "no-store");
  });
  await t.test("homepage serves the package or generated app", async () => {
    const response = await request("/");
    if (existsSync(new URL("../lib/workspace/access.ts", import.meta.url))) {
      assert.equal(response.status, 307);
      assert.match(
        response.headers.get("location") ?? "",
        /\/dashboard\/agent/,
      );
      const skills = await request("/eve/v1/skills");
      assert.equal(skills.status, 401);
      assert.match(skills.headers.get("cache-control") ?? "", /no-store/);
      for (const path of ["skills", "settings"]) {
        const restricted = await request(`/dashboard/${path}`);
        assert.equal(restricted.status, 307);
        assert.match(restricted.headers.get("location") ?? "", /\/sign-in/);
      }
      return;
    }
    assert.equal(response.status, 200);
    const html = await response.text();
    if (existsSync(new URL("../app/(labs)/page.tsx", import.meta.url))) {
      assert.match(html, /npx ai-startup/);
      assert.doesNotMatch(html, /href="\/(example|sign-up|pricing)"/);
      assert.equal((await request("/example")).status, 404);
      return;
    }
    assert.match(html, /One AI agent/);
    assert.match(html, /across your apps/);
    assert.match(html, /href="\/sign-up"/);
    assert.match(html, /href="\/dashboard"/);
    assert.match(html, /Get started/);
    assert.doesNotMatch(html, /REFERENCE APP \/ FOUNDATION|payments/i);
  });
  await t.test(
    "chat history requires sign-in and is never cached",
    async () => {
      const response = await request("/api/private/chats");
      assert.equal(response.status, 401);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    },
  );
  for (const method of ["GET", "POST"]) {
    await t.test(`${method} schedules requires sign-in`, async () => {
      const response = await request("/eve/v1/schedules", { method });
      assert.equal(response.status, 401);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    });
  }
  await t.test("schedules page requires sign-in", async () => {
    const response = await request("/dashboard/schedules");
    assert.ok([307, 308].includes(response.status));
    assert.match(response.headers.get("location") ?? "", /\/sign-in/);
  });
  await t.test("dashboard requires sign-in", async () => {
    const response = await request("/dashboard");
    assert.ok([307, 308].includes(response.status));
    assert.match(response.headers.get("location") ?? "", /\/sign-in/);
  });
  await t.test("agent page requires sign-in", async () => {
    const response = await request("/dashboard/agent");
    assert.ok([307, 308].includes(response.status));
    assert.match(response.headers.get("location") ?? "", /\/sign-in/);
  });
  for (const path of [
    "/eve/v1/session",
    "/eve/v1/session/wrun_unowned",
    "/eve/v1/session/wrun_unowned/cancel",
    "/eve/v1/session/wrun_unowned/clear",
    "/eve/v1/session/wrun_unowned/compact",
    "/eve/v1/session/wrun_unowned/reset",
    "/eve/v1/session/wrun_unowned/end",
  ])
    await t.test(`anonymous denial: ${path}`, async () => {
      const response = await request(path, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: '{"message":"hello"}',
      });
      assert.equal(response.status, 401);
      const body = await response.json();
      assert.equal(body.ok, false);
      assert.equal(body.code, "unauthorized");
    });
  await t.test("stream replay requires authentication", async () => {
    const response = await request(
      "/eve/v1/session/wrun_unowned/stream?startIndex=0",
    );
    assert.equal(response.status, 401);
  });
  for (const [method, path] of [
    ["GET", "/eve/v1/info"],
    ["POST", "/eve/v1/callback/unused"],
    ["POST", "/eve/v1/task-input/unused"],
    ["POST", "/eve/v1/activity/unused"],
  ])
    await t.test(`unused EVE surface omitted: ${path}`, async () => {
      const response = await request(path, { method });
      assert.equal(response.status, 404);
    });
});
