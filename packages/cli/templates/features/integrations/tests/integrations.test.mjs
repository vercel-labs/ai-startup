import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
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

// eve registers every file in this directory for every user. A static
// connection beside the resolver would hand one user's grant to everyone, so
// the resolver has to be the only file there.
test("the dynamic resolver is the only connection eve discovers", () => {
  const files = readdirSync(new URL("../agent/connections", import.meta.url));
  assert.deepEqual(files.sort(), ["integrations.ts"]);
});
