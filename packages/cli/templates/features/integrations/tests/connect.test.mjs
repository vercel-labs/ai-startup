import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { readIntegrationStatuses } from "../lib/connect.ts";
import { integrationIds } from "../lib/integrations.ts";

// Connect is faked at the network edge: the SDK's own getToken, cache and
// error mapping run for real against this fetch.
const OIDC_TOKEN = [
  Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url"),
  Buffer.from(
    JSON.stringify({ sub: "test", exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString("base64url"),
  "signature",
].join(".");

const realFetch = globalThis.fetch;
const realError = console.error;
let requests;
let logged;

function fakeConnect(respond) {
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    if (!href.includes("/v1/connect/token/")) return realFetch(url, init);
    const connector = decodeURIComponent(href.split("/v1/connect/token/")[1]);
    requests.push(connector);
    return respond(connector);
  };
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let user = 0;
function freshUser() {
  user += 1;
  return `user_${process.pid}_${user}`;
}

beforeEach(() => {
  process.env.VERCEL_OIDC_TOKEN = OIDC_TOKEN;
  requests = [];
  logged = [];
  console.error = (...args) => logged.push(args);
});

afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

// Disconnect revokes the grant in the instance that ran it. The live run read
// a private repo 4 minutes later from an agent instance still holding a cached
// token, so every probe has to ask Connect.
test("a grant revoked from another instance reads as disconnected on the next probe", async () => {
  let granted = true;
  fakeConnect(() =>
    granted
      ? json(200, { token: "tok_user", expiresAt: Date.now() + 3_600_000 })
      : json(404, { error: { code: "no_token", message: "No token" } }),
  );
  const userId = freshUser();

  const before = await readIntegrationStatuses(userId);
  granted = false;
  const after = await readIntegrationStatuses(userId);

  assert.ok(before.every((status) => status === "connected"));
  assert.ok(after.every((status) => status === "disconnected"));
  assert.equal(requests.length, integrationIds.length * 2);
});

test("a missing grant reads as disconnected without logging", async () => {
  fakeConnect(() =>
    json(404, { error: { code: "no_token", message: "No token" } }),
  );

  const statuses = await readIntegrationStatuses(freshUser());

  assert.ok(statuses.every((status) => status === "disconnected"));
  assert.deepEqual(logged, []);
});

// A quota 429 or an expired OIDC token used to vanish into "not-configured"
// with nothing in the log, indistinguishable from an unconfigured connector.
test("a Connect failure is logged with the integration and error code", async () => {
  fakeConnect(() =>
    json(429, {
      error: { code: "rate_limited", message: "Too many token requests" },
    }),
  );

  const statuses = await readIntegrationStatuses(freshUser());

  assert.ok(statuses.every((status) => status === "not-configured"));
  assert.equal(logged.length, integrationIds.length);
  const text = logged
    .map((args) =>
      args
        .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
        .join(" "),
    )
    .join("\n");
  for (const id of integrationIds) assert.match(text, new RegExp(`"${id}"`));
  assert.match(text, /rate_limited/);
  assert.match(text, /429/);
  assert.doesNotMatch(text, new RegExp(OIDC_TOKEN.split(".")[1]));
});

test("a missing local OIDC token is logged, not swallowed", async () => {
  delete process.env.VERCEL_OIDC_TOKEN;
  fakeConnect(() => json(500, {}));
  // Point the OIDC refresh at nothing so it fails fast without a linked project.
  const cwd = process.cwd();
  process.chdir(new URL("./", import.meta.url).pathname);
  try {
    const statuses = await readIntegrationStatuses(freshUser());
    assert.ok(statuses.every((status) => status === "not-configured"));
  } finally {
    process.chdir(cwd);
  }
  assert.equal(requests.length, 0);
  assert.equal(logged.length, integrationIds.length);
});

// The live run logged 7 "Connector not found" errors on every model call: the
// agent probes every integration each turn, and setup had created only one.
test("a connector that does not exist is looked up once and warned about once", async () => {
  fakeConnect((connector) =>
    json(404, {
      error: {
        code: "not_found",
        message: `Connector not found: ${connector}`,
      },
    }),
  );
  const warned = [];
  const realWarn = console.warn;
  console.warn = (...args) => warned.push(args);
  try {
    const first = await readIntegrationStatuses(freshUser());
    const second = await readIntegrationStatuses(freshUser());

    assert.ok(first.every((status) => status === "not-configured"));
    assert.deepEqual(second, first);
    assert.equal(requests.length, integrationIds.length);
    assert.deepEqual(logged, []);
    assert.equal(warned.length, integrationIds.length);
  } finally {
    console.warn = realWarn;
  }
});

// A connector created after the instance first saw a 404 has to reach the
// agent without a redeploy or a visit to the integrations page.
test("a missing connector is looked up again after a minute", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const realWarn = console.warn;
  console.warn = () => {};
  try {
    let exists = false;
    fakeConnect((connector) =>
      exists
        ? json(200, { token: "tok_user", expiresAt: Date.now() + 3_600_000 })
        : json(404, {
            error: {
              code: "not_found",
              message: `Connector not found: ${connector}`,
            },
          }),
    );
    const userId = freshUser();
    await readIntegrationStatuses(userId);
    exists = true;

    const soon = await readIntegrationStatuses(userId);
    assert.ok(soon.every((status) => status === "not-configured"));

    mock.timers.tick(60_001);
    const later = await readIntegrationStatuses(userId);
    assert.ok(later.every((status) => status === "connected"));
  } finally {
    console.warn = realWarn;
    mock.timers.reset();
  }
});

// A connector detached from the project answered 403 on every model call in
// the live run, each logged as an error.
test("a connector not attached to the project is looked up once and warned about once", async () => {
  fakeConnect(() =>
    json(403, {
      error: {
        code: "forbidden",
        message: "Connector is not linked to this project",
      },
    }),
  );
  const warned = [];
  const realWarn = console.warn;
  console.warn = (...args) => warned.push(args);
  try {
    const first = await readIntegrationStatuses(freshUser());
    const second = await readIntegrationStatuses(freshUser());

    assert.ok(first.every((status) => status === "not-configured"));
    assert.deepEqual(second, first);
    assert.equal(requests.length, integrationIds.length);
    assert.deepEqual(logged, []);
    assert.equal(warned.length, integrationIds.length);
    assert.match(String(warned[0][0]), /vercel connect attach/);
  } finally {
    console.warn = realWarn;
  }
});
