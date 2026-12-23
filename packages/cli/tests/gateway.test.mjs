// The AI Gateway check reads the models from the shared configuration, the
// credential from .env.local, and the verdicts from the annotated catalog.
// These tests pin all three, and the request, without an AI Gateway account.

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const {
  GATEWAY_MODELS_URL,
  agentModels,
  blockedByPlan,
  checkGatewayAccess,
  describeVerdict,
  gatewayCredential,
  readAccess,
  readAgentModels,
  pickModels,
  rewriteAgentModels,
} = await import("../src/setup/gateway.ts");

const scratch = mkdtempSync(join(tmpdir(), "ai-startup-gateway-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const configPath = "lib/agent/chat-models.json";

function app(files) {
  const root = mkdtempSync(join(scratch, "app-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

test("reads the primary model and the gateway fallbacks from the generated agent", () => {
  const root = app({
    "agent/agent.ts": readFileSync(
      join(cliRoot, "templates/base/agent/agent.ts"),
      "utf8",
    ),
    [configPath]: readFileSync(
      join(cliRoot, "templates/base", configPath),
      "utf8",
    ),
  });
  assert.deepEqual(readAgentModels(root), [
    "google/gemini-2.5-flash",
    "openai/gpt-5-mini",
  ]);
});

test("an agent without a literal model yields nothing, so the check skips", () => {
  assert.deepEqual(
    agentModels("export default defineAgent({ model: pick() })"),
    [],
  );
  assert.deepEqual(agentModels('defineAgent({ model: "openai/gpt-5-mini" })'), [
    "openai/gpt-5-mini",
  ]);
  assert.deepEqual(readAgentModels(app({})), []);
});

test("an explicit key wins over the pulled OIDC token, and blanks count as absent", () => {
  assert.deepEqual(
    gatewayCredential(
      app({
        ".env.local": 'VERCEL_OIDC_TOKEN="oidc"\nAI_GATEWAY_API_KEY=key\n',
      }),
    ),
    { key: "AI_GATEWAY_API_KEY", token: "key" },
  );
  assert.deepEqual(
    gatewayCredential(
      app({ ".env.local": "AI_GATEWAY_API_KEY=\nVERCEL_OIDC_TOKEN=oidc\n" }),
    ),
    { key: "VERCEL_OIDC_TOKEN", token: "oidc" },
  );
  assert.equal(
    gatewayCredential(app({ ".env.local": "AI_GATEWAY_API_KEY=\n" })),
    null,
  );
  assert.equal(gatewayCredential(app({})), null);
});

test("verdicts follow the configured order and flag models the catalog lacks", () => {
  const access = readAccess(
    {
      data: [
        {
          id: "google/gemini-3-flash",
          model_eligibility: { status: "eligible" },
        },
        {
          id: "zai/glm-5.3",
          model_eligibility: {
            status: "ineligible",
            category: "policy",
            reason: "free_tier",
          },
        },
        { id: "openai/gpt-5-mini", model_eligibility: { status: "pending" } },
      ],
      request_context_availability: { http: "available" },
    },
    ["zai/glm-5.3", "google/gemini-3-flash", "openai/gpt-5-mini", "acme/typo"],
  );
  assert.deepEqual(
    access.verdicts.map((verdict) => verdict.status),
    ["ineligible", "eligible", "unknown", "missing"],
  );
  assert.equal(access.account, "available");
  assert.equal(
    describeVerdict(access.verdicts[0]),
    "zai/glm-5.3 (policy: free_tier)",
  );
  assert.equal(
    describeVerdict(access.verdicts[3]),
    "acme/typo (not in the catalog)",
  );
});

test("account admission is read whether the runtime entry is a string or an object", () => {
  assert.equal(
    readAccess(
      { request_context_availability: { http: { status: "unavailable" } } },
      [],
    ).account,
    "unavailable",
  );
  assert.equal(readAccess({}, []).account, "unknown");
});

test("the request carries the credential as a bearer token and reports failures", async () => {
  const seen = [];
  const ok = await checkGatewayAccess(
    ["zai/glm-5.3"],
    { key: "VERCEL_OIDC_TOKEN", token: "secret" },
    async (url, init) => {
      seen.push({ url, authorization: init.headers.Authorization });
      return Response.json({
        data: [
          { id: "zai/glm-5.3", model_eligibility: { status: "eligible" } },
        ],
        request_context_availability: { http: "available" },
      });
    },
  );
  assert.deepEqual(seen, [
    { url: GATEWAY_MODELS_URL, authorization: "Bearer secret" },
  ]);
  assert.equal(ok.ok, true);
  assert.equal(ok.access.verdicts[0].status, "eligible");

  const rejected = await checkGatewayAccess(
    ["zai/glm-5.3"],
    { key: "VERCEL_OIDC_TOKEN", token: "expired" },
    async () => new Response("", { status: 401 }),
  );
  assert.deepEqual(rejected, {
    ok: false,
    status: 401,
    error: "AI Gateway answered 401",
  });

  const offline = await checkGatewayAccess(
    ["zai/glm-5.3"],
    { key: "AI_GATEWAY_API_KEY", token: "key" },
    async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    },
  );
  assert.deepEqual(offline, { ok: false, error: "getaddrinfo ENOTFOUND" });
});

test("the eligible list keeps only callable language models, without batch variants", () => {
  const access = readAccess(
    {
      data: [
        {
          id: "zai/glm-4.7",
          type: "language",
          model_eligibility: { status: "eligible" },
        },
        {
          id: "zai/glm-4.7-batch",
          type: "language",
          model_eligibility: { status: "eligible" },
        },
        {
          id: "zai/glm-5.3",
          type: "language",
          model_eligibility: {
            status: "ineligible",
            reason: "plan_restricted",
          },
        },
        {
          id: "openai/text-embed",
          type: "embedding",
          model_eligibility: { status: "eligible" },
        },
      ],
    },
    ["zai/glm-5.3"],
  );
  assert.deepEqual(access.eligible, ["zai/glm-4.7"]);
  assert.equal(blockedByPlan(access.verdicts), true);
  assert.equal(
    blockedByPlan([{ id: "a", status: "ineligible", reason: "region" }]),
    false,
  );
});

test("free-tier picks follow the preference order and only use callable models", () => {
  assert.deepEqual(
    pickModels([
      "google/gemini-2.5-flash",
      "openai/gpt-5-mini",
      "zai/glm-4.7",
      "zai/glm-4.6",
    ]),
    {
      model: "google/gemini-2.5-flash",
      fallbacks: ["openai/gpt-5-mini"],
    },
  );
  assert.deepEqual(pickModels(["openai/gpt-4.1-mini"]), {
    model: "openai/gpt-4.1-mini",
    fallbacks: [],
  });
  assert.equal(pickModels(["acme/unknown"]), null);
  assert.equal(pickModels(["zai/glm-4.7", "zai/glm-4.6"]), null);
});

test("switching models can still rewrite literals in an older generated app", () => {
  const source =
    'defineAgent({ model: "primary/model", modelOptions: { providerOptions: { gateway: { models: ["fallback/one"] } } } })';
  const next = rewriteAgentModels(source, "zai/glm-4.7", ["openai/gpt-5-mini"]);
  assert.deepEqual(agentModels(next), ["zai/glm-4.7", "openai/gpt-5-mini"]);
  // Everything but the two model settings is untouched.
  assert.equal(
    next.replace(/\bmodel:[^,]+,/, "").replace(/\bmodels:[^\]]*\]/, ""),
    source.replace(/\bmodel:[^,]+,/, "").replace(/\bmodels:[^\]]*\]/, ""),
  );
  assert.equal(
    rewriteAgentModels(
      "export default defineAgent({ model: pick() })",
      "x",
      [],
    ),
    null,
  );
});

test("switching Auto in a new app updates the shared config without editing agent source", async () => {
  const { writeAgentModels } = await import("../src/setup/gateway.ts");
  const agent = readFileSync(
    join(cliRoot, "templates/base/agent/agent.ts"),
    "utf8",
  );
  const root = app({
    "agent/agent.ts": agent,
    [configPath]: readFileSync(
      join(cliRoot, "templates/base", configPath),
      "utf8",
    ),
  });
  assert.ok(
    writeAgentModels(root, "openai/gpt-4.1-mini", ["meta/llama-4-maverick"]),
  );
  assert.deepEqual(readAgentModels(root), [
    "openai/gpt-4.1-mini",
    "meta/llama-4-maverick",
  ]);
  assert.equal(readFileSync(join(root, "agent/agent.ts"), "utf8"), agent);
});
