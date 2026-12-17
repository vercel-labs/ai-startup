import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { integrationIds, integrations } from "../lib/integrations.ts";

// The catalog is the only thing the dynamic resolver reads when it registers
// a connected service, so a bad URL or a connector for a different service
// surfaces as a failed tool call mid-conversation rather than at build time.
test("each catalog entry names an MCP endpoint and its own connector", () => {
  assert.ok(integrationIds.length > 0, "no integrations are configured");
  for (const id of integrationIds) {
    const { url, connector } = integrations[id];
    assert.equal(new URL(url).protocol, "https:", `${id}: ${url} is not https`);
    assert.ok(
      connector.startsWith(`${id}/`),
      `${id}: connector ${connector} belongs to another service`,
    );
  }
});

// Dashboard connections stay behind the per-user resolver. Only allow
// additional agent-wide connections explicitly installed from Eve.
test("only opted-in Eve connections accompany the dynamic resolver", () => {
  const { eve = [] } = JSON.parse(
    readFileSync(new URL("../.ai-startup.json", import.meta.url), "utf8"),
  );
  const expected = ["integrations.ts"];
  for (const item of eve) {
    if (!item.startsWith("connection/")) continue;
    const id = item.slice("connection/".length);
    assert.ok(!integrationIds.includes(id), `${id} must use the resolver`);
    expected.push(`${id}.ts`);
  }
  const files = readdirSync(new URL("../agent/connections", import.meta.url));
  assert.deepEqual(files.sort(), expected.sort());
});
