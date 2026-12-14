import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Read-only/anonymous app probes. Vercel CLI handles its own protection bypass;
// no app cookies, tokens, provider calls, migrations, or test-user creation here.
const appRoot = fileURLToPath(new URL("../", import.meta.url));
const project = JSON.parse(
  await readFile(new URL("../.vercel/project.json", import.meta.url), "utf8"),
);
const input = process.argv[2];
if (!input) throw new Error("Provide the inspected preview deployment URL");
const url = new URL(input);
assert.ok(
  url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.pathname === "/",
  "A credential-free HTTPS deployment origin is required",
);

const unauthenticated = await fetch(url, {
  redirect: "manual",
  signal: AbortSignal.timeout(15_000),
});
assert.ok(
  [302, 307, 401, 403].includes(unauthenticated.status),
  "Deployment must remain protected without a bypass",
);
if ([302, 307].includes(unauthenticated.status)) {
  const login = new URL(unauthenticated.headers.get("location") ?? "", url);
  assert.equal(
    login.origin,
    "https://vercel.com",
    "Expected Vercel authentication, not an application redirect",
  );
}
await unauthenticated.body?.cancel();
console.log(
  `PASS: deployment protection rejects unauthenticated access (${unauthenticated.status})`,
);

const checks = [
  {
    path: "/api/health",
    status: 200,
    json: { status: "ok", service: "reference-app" },
  },
  {
    path: "/api/health/database",
    status: 200,
    json: { status: "ok", database: "reachable" },
  },
  { path: "/api/auth/session", status: 200, json: null },
  { path: "/api/private/profile", status: 401 },
  { path: "/eve/v1/health", status: 200, json: { ok: true, status: "ready" } },
  {
    path: "/eve/v1/session",
    method: "POST",
    status: 401,
    json: { ok: false, code: "unauthenticated" },
  },
  { path: "/eve/v1/info", status: 404 },
  { path: "/sign-in", status: 200, includes: 'name="password"' },
];
for (const check of checks) {
  const args = [
    "curl",
    check.path,
    "--deployment",
    url.origin,
    "--scope",
    project.orgId,
    "--",
    "--silent",
    "--show-error",
    "--max-time",
    "30",
    "--write-out",
    "\n__STATUS__:%{http_code}",
  ];
  if (check.method)
    args.push(
      "--request",
      check.method,
      "--header",
      "Content-Type: application/json",
      "--data",
      "{}",
    );
  const result = spawnSync("vercel", args, {
    cwd: appRoot,
    encoding: "utf8",
    maxBuffer: 2_000_000,
  });
  // Do not dump CLI output: bypass setup and upstream diagnostics can be sensitive.
  assert.equal(
    result.status,
    0,
    `Vercel curl failed for ${check.path}; details withheld`,
  );
  const marker = result.stdout.lastIndexOf("\n__STATUS__:");
  assert.ok(marker >= 0, `Missing HTTP status for ${check.path}`);
  const status = Number(
    result.stdout.slice(marker + "\n__STATUS__:".length).trim(),
  );
  assert.equal(
    status,
    check.status,
    `Unexpected HTTP status for ${check.path}`,
  );
  const body = result.stdout.slice(0, marker);
  if (Object.hasOwn(check, "json"))
    assert.deepEqual(JSON.parse(body), check.json);
  if (check.includes)
    assert.ok(
      body.includes(check.includes),
      `Expected content missing from ${check.path}`,
    );
  console.log(`PASS: ${check.method ?? "GET"} ${check.path} (${status})`);
}
console.log(
  "PASS: hosted routing/configuration checks; browser interaction and live hosted agent execution remain separate gates.",
);
