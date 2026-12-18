// The Stripe steps read their key from .env.local, parse raw API JSON from the
// Stripe CLI, and must create exactly the prices the generated app looks up.
// These tests pin those three seams without a Stripe account.

import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const {
  endpointSecret,
  firstListedId,
  isWebhookSecret,
  keyMode,
  listenSecret,
  objectId,
  parseEnv,
  readLocalEnv,
  writeLocalEnv,
} = await import("../src/setup/stripe.ts");
const {
  paidTiers,
  priceCreateArgv,
  priceLookupArgv,
  WEBHOOK_EVENTS,
  webhookEndpointArgv,
} = await import("../src/catalog/billing.ts");
const { parseProductionDomain } = await import("../src/setup/vercel.ts");

const owned = [];
after(() => {
  for (const path of owned) rmSync(path, { recursive: true, force: true });
});

test("the env parser reads quoted, exported, and commented lines the way dotenv does", () => {
  const values = parseEnv(
    [
      "# comment",
      "",
      "STRIPE_SECRET_KEY=sk_test_abc",
      'BETTER_AUTH_URL="http://localhost:3000"',
      "export DATABASE_URL='postgres://x'",
      "lowercase=ignored",
      "TRAILING=value # not a comment in dotenv, kept verbatim",
    ].join("\n"),
  );
  assert.equal(values.STRIPE_SECRET_KEY, "sk_test_abc");
  assert.equal(values.BETTER_AUTH_URL, "http://localhost:3000");
  assert.equal(values.DATABASE_URL, "postgres://x");
  assert.equal(values.lowercase, undefined);
  assert.equal(
    values.TRAILING,
    "value # not a comment in dotenv, kept verbatim",
  );
});

test("writing a local variable replaces in place, appends when absent, and keeps 0600", () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-startup-stripe-"));
  owned.push(dir);
  writeFileSync(
    join(dir, ".env.local"),
    "# generated\nBETTER_AUTH_SECRET=keep\nSTRIPE_WEBHOOK_SECRET=whsec_old\n",
    { mode: 0o600 },
  );
  writeLocalEnv(dir, "STRIPE_WEBHOOK_SECRET", "whsec_new");
  writeLocalEnv(dir, "STRIPE_SECRET_KEY", "sk_test_1");
  const text = readFileSync(join(dir, ".env.local"), "utf8");
  assert.equal(text.match(/^STRIPE_WEBHOOK_SECRET=/gm).length, 1);
  assert.match(text, /^STRIPE_WEBHOOK_SECRET=whsec_new$/m);
  assert.match(text, /^BETTER_AUTH_SECRET=keep$/m);
  assert.match(text, /^STRIPE_SECRET_KEY=sk_test_1$/m);
  assert.equal(statSync(join(dir, ".env.local")).mode & 0o777, 0o600);
  // Node 26 returns a null-prototype dictionary from util.parseEnv.
  assert.deepEqual(
    { ...readLocalEnv(dir) },
    {
      BETTER_AUTH_SECRET: "keep",
      STRIPE_WEBHOOK_SECRET: "whsec_new",
      STRIPE_SECRET_KEY: "sk_test_1",
    },
  );
  assert.deepEqual(readLocalEnv(join(dir, "missing")), {});
});

test("key mode is read from the prefix; placeholders and unknown shapes are refused", () => {
  assert.equal(keyMode("sk_test_51Habc123XYZ"), "test");
  assert.equal(keyMode("rk_live_51Habc123XYZ"), "live");
  // The generator seeds .env.local with the .env.example placeholder.
  assert.equal(keyMode("sk_test_..."), null);
  assert.equal(keyMode("pk_test_51Habc123XYZ"), null);
  assert.equal(keyMode(""), null);
  assert.equal(isWebhookSecret("whsec_abcDEF12345"), true);
  assert.equal(isWebhookSecret("whsec_..."), false);
  assert.equal(isWebhookSecret(undefined), false);
});

// `--active` is a boolean flag in the Stripe CLI; `--active true` fails with
// "requires exactly 0 positional arguments" (seen in a real run).
test("the price lookup never leaves a stray positional argument", () => {
  const argv = priceLookupArgv(paidTiers[0]);
  const valueFlags = new Set(["--lookup-keys", "--limit"]);
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith("--")) continue;
    assert.ok(
      valueFlags.has(argv[i - 1]),
      `${argv[i]} is not the value of a flag that takes one`,
    );
  }
  assert.ok(argv.includes("--active=true"));
});

test("Stripe CLI responses are read as the raw API objects they are", () => {
  const price = JSON.stringify({ id: "price_1", object: "price" });
  assert.equal(objectId(price), "price_1");
  assert.equal(objectId(`Checking for updates...\n${price}`), "price_1");
  assert.equal(objectId("not json"), null);

  const list = JSON.stringify({ object: "list", data: [{ id: "price_9" }] });
  assert.equal(firstListedId(list), "price_9");
  assert.equal(
    firstListedId(JSON.stringify({ object: "list", data: [] })),
    null,
  );

  const endpoint = JSON.stringify({ id: "we_1", secret: "whsec_abcDEF12345" });
  assert.equal(endpointSecret(endpoint), "whsec_abcDEF12345");
  assert.equal(endpointSecret(JSON.stringify({ id: "we_1" })), null);

  assert.equal(listenSecret("whsec_LOCAL123\n"), "whsec_LOCAL123");
  assert.equal(listenSecret("Ready! nothing here"), null);
});

test("the webhook endpoint subscribes to exactly the events the route handles", () => {
  const argv = webhookEndpointArgv(
    "https://acme.vercel.app/api/billing/webhook",
  );
  const enabled = argv.filter((_, i) => argv[i - 1] === "--enabled-events");
  assert.deepEqual(enabled, [...WEBHOOK_EVENTS]);
  assert.ok(argv.includes("--api-version"));
});

// The app resolves each price by lookup key and shows the amount from its own
// plan table, so the CLI must create what the template expects, verbatim.
test("the CLI creates the tiers the template's plan table names", () => {
  const source = readFileSync(
    join(cliRoot, "templates/features/billing/lib/billing/plans.ts"),
    "utf8",
  );
  const stripeSource = readFileSync(
    join(cliRoot, "templates/features/billing/lib/billing/stripe.ts"),
    "utf8",
  );
  for (const tier of paidTiers) {
    assert.match(source, new RegExp(`lookupKey: "${tier.lookupKey}"`), tier.id);
    assert.match(
      source,
      new RegExp(`priceCents: ${tier.unitAmount}\\b`),
      `${tier.id} amount`,
    );
    const argv = priceCreateArgv(tier, "prod_x");
    assert.equal(
      argv[argv.indexOf("--unit-amount") + 1],
      String(tier.unitAmount),
    );
    assert.equal(argv[argv.indexOf("--lookup-key") + 1], tier.lookupKey);
    assert.equal(argv[argv.indexOf("--recurring.interval") + 1], "month");
  }
  for (const event of WEBHOOK_EVENTS) {
    assert.match(stripeSource, new RegExp(`"${event.replace(/\./g, "\\.")}"`));
  }
});

/** `vercel api` prints a hint line before the JSON on the same stream. */
const domainListing = (domains) =>
  `<claude-code-hint v="1" type="plugin" value="vercel@claude-plugins-official" />\n${JSON.stringify({ domains, pagination: { count: domains.length } })}`;
const projectDomain = (listing) => parseProductionDomain(listing, "prj_demo");
const domain = (name, extra = {}) => ({
  name,
  redirect: null,
  gitBranch: null,
  customEnvironmentId: null,
  verified: true,
  projectId: "prj_demo",
  ...extra,
});

test("the webhook host is the project's production domain, known before any deploy", () => {
  // A never-deployed project on a team with its own default suffix.
  assert.equal(
    projectDomain(domainListing([domain("my-startup.example.com")])),
    "my-startup.example.com",
  );
  assert.equal(
    projectDomain(
      domainListing([
        domain("my-startup-git-dev.vercel.app", { gitBranch: "dev" }),
        domain("www.example.com", { redirect: "example.com" }),
        domain("staging.example.com", { customEnvironmentId: "env_1" }),
        domain("pending.example.com", { verified: false }),
        domain("my-startup.vercel.app"),
        domain("example.com"),
      ]),
    ),
    "example.com",
    "a custom production domain wins; redirects, branches, environments, and unverified domains never do",
  );
  assert.equal(
    projectDomain(
      domainListing([
        domain("my-startup-git-dev.vercel.app", { gitBranch: "dev" }),
        domain("my-startup.vercel.app"),
      ]),
    ),
    "my-startup.vercel.app",
  );
  assert.equal(projectDomain(domainListing([])), null);
  assert.equal(projectDomain("Error: Not authorized"), null);
});

test("Stripe setup requires a verified hostname for the linked project", () => {
  const collision = domain("demo.vercel.app", { projectId: "prj_other" });
  const invalid = [
    collision,
    domain("unverified.example.com", { verified: undefined }),
    domain("unknown.example.com", { projectId: undefined }),
    domain("app.example.com@other.example.com"),
    domain("app.example.com/path"),
  ];
  assert.equal(projectDomain(domainListing(invalid)), null);
  assert.equal(
    projectDomain(domainListing([collision, domain("demo-123.vercel.app")])),
    "demo-123.vercel.app",
  );
});
