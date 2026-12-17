// Engine tests run against the bundled dist, because that is what ships. A
// green test here therefore says something about the tarball, not about the
// TypeScript sources it was built from.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bin = join(cliRoot, "bin", "ai-startup.mjs");

const owned = [];
function workspace(prefix = "ai-startup-test-") {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  owned.push(directory);
  return directory;
}
after(() => {
  for (const directory of owned)
    rmSync(directory, { recursive: true, force: true });
});

function cli(args, options = {}) {
  return execFileSync(process.execPath, [bin, ...args], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", CI: "1" },
    ...options,
  });
}

/** Joins a wrapped command block back into the one-line form SETUP.md prints. */
function flattenCommands(output) {
  return output
    .split("\n")
    .map((line) =>
      line
        .replace(/[|│]/g, " ")
        .replace(/\\\s*$/, " ")
        .trim(),
    )
    .join(" ")
    .replace(/\s+/g, " ");
}

/* -------------------------------------------------------------------------- */

test("--help and list run without a terminal", () => {
  assert.match(cli(["--help"]), /npx ai-startup/);
  const listed = cli(["list"]);
  assert.match(listed, /Optional features/);
  assert.match(listed, /notion/);
  assert.match(listed, /Integrations/);
  assert.match(listed, /Always included/);
  assert.match(listed, /Agent sandbox/);
  const optional = listed.split("Optional features")[1] ?? "";
  assert.doesNotMatch(
    optional,
    /agent-sandbox/,
    "sandbox is forced, not a selector toggle",
  );
  for (const id of ["firewall", "observability"]) {
    assert.doesNotMatch(
      optional,
      new RegExp(id),
      `${id} is forced: Vercel runs it, so a toggle would change nothing`,
    );
  }
});

test("an unknown option fails loudly instead of being ignored", () => {
  try {
    cli(["--wat"]);
    assert.fail("expected a non-zero exit");
  } catch (error) {
    assert.equal(error.status, 2);
    assert.match(`${error.stdout}${error.stderr}`, /Unknown option/);
  }
});

test("an unknown integration names what is available", () => {
  const target = join(workspace(), "app");
  try {
    cli([target, "--yes", "--integrations", "nope"]);
    assert.fail("expected a non-zero exit");
  } catch (error) {
    assert.equal(error.status, 1);
    assert.match(error.stdout, /Unknown integration/);
    assert.match(error.stdout, /notion/);
  }
});

test("Stripe is available for billing only", () => {
  const catalog = JSON.parse(cli(["list", "--json"]));
  assert.ok(catalog.features.some(({ id }) => id === "billing"));
  assert.ok(!catalog.integrations.some(({ id }) => id === "stripe"));
});

test("--dry-run writes nothing and touches no network", () => {
  const root = workspace();
  const target = join(root, "app");
  const output = cli([target, "--yes", "--dry-run", "--all-integrations"]);
  assert.match(output, /Dry run/);
  assert.deepEqual(readdirSync(root), []);
});

// The human dry run reports how many files it would write, not which; --json
// is where the list lives, so that is where the list is checked.
test("the plan names the files a selection brings with it", () => {
  const root = workspace();
  const plan = JSON.parse(
    cli([join(root, "app"), "--yes", "--json", "--all-integrations"], {
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const written = [...plan.files, ...plan.generated].map((file) => file.to);
  assert.ok(written.includes("agent/connections/integrations.ts"));
  assert.ok(
    written.includes("agent/sandbox/sandbox.ts"),
    "sandbox ships with the core, not as a selector toggle",
  );
  assert.deepEqual(readdirSync(root), []);
});

// The templates come from a pnpm workspace. A project generated for another
// manager must not call pnpm, which may not be installed where it builds.
test("script calls and the eve build command use the chosen package manager", () => {
  const planFor = (manager) =>
    JSON.parse(
      cli(
        [
          join(workspace(), "app"),
          "--yes",
          "--json",
          "--package-manager",
          manager,
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      ),
    );
  for (const [manager, runner] of [
    ["pnpm", "pnpm"],
    ["npm", "npm run"],
    ["yarn", "yarn"],
    ["bun", "bun run"],
  ]) {
    const plan = planFor(manager);
    assert.equal(
      plan.packageJson.scripts.build,
      `([ -n "$VERCEL" ] || ${runner} build:agent) && next build`,
      manager,
    );
    const nextConfig = plan.anchors.find(
      (entry) => entry.anchor === "next-config",
    );
    assert.match(
      nextConfig.body,
      new RegExp(`eveBuildCommand: "${runner} build:agent"`),
      manager,
    );
  }
});

test("the plan is identical across runs and independent of cwd", () => {
  // --json puts the plan on stdout alone; narration goes to stderr.
  const read = (cwd) =>
    JSON.parse(
      cli(
        [
          "out",
          "--yes",
          "--json",
          "--name",
          "fixed-name",
          "--features",
          "blog,analytics,bot-protection",
          "--integrations",
          "notion,github",
        ],
        { cwd, stdio: ["ignore", "pipe", "ignore"] },
      ),
    );
  const a = read(workspace());
  const b = read(workspace());
  assert.deepEqual(a, b);
  // No machine paths, timestamps, or randomness leaked into the plan.
  const serialized = JSON.stringify(a);
  assert.doesNotMatch(serialized, /\/(private\/)?(var|tmp|Users|home)\//);
  assert.doesNotMatch(serialized, /\d{4}-\d{2}-\d{2}T/);
});

test("selecting an integration pulls in the page that renders it", () => {
  const target = join(workspace(), "app");
  const plan = JSON.parse(
    cli([target, "--yes", "--json", "--integrations", "notion"], {
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  assert.ok(
    plan.files.some(
      (file) =>
        file.to === "app/dashboard/integrations/page.tsx" &&
        file.owner === "integrations",
    ),
  );
  assert.ok(
    plan.files.some(
      (file) =>
        file.to === "agent/connections/integrations.ts" &&
        file.owner === "integrations",
    ),
  );
});

test("no integrations means no integrations page and no connection files", () => {
  const target = join(workspace(), "app");
  const plan = JSON.parse(
    cli([target, "--yes", "--json", "--no-integrations"], {
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const written = [...plan.files, ...plan.generated].map((file) => file.to);
  assert.ok(!written.some((path) => path.includes("dashboard/integrations")));
  assert.ok(!written.some((path) => path.startsWith("agent/connections")));
  assert.ok(!written.includes("agent/tools/connected_apps.ts"));
  assert.ok(written.includes("agent/schedules/tasks.ts"));
  assert.ok(written.includes("agent/tools/schedule_dashboard.ts"));
  const output = cli([target, "--yes", "--dry-run", "--no-integrations"]);
  assert.match(output, /Integrations\s+none/);
});

test("an empty integration catalog is still readable by the code that reads it", () => {
  const target = join(workspace(), "app");
  cli([
    target,
    "--yes",
    "--no-integrations",
    "--no-install",
    "--no-git",
    "--no-setup",
  ]);
  const catalog = readFileSync(join(target, "lib/integrations.ts"), "utf8");
  const { scripts } = JSON.parse(
    readFileSync(join(target, "package.json"), "utf8"),
  );
  assert.equal(scripts["test:billing"], undefined);
  assert.doesNotMatch(
    readFileSync(join(target, "agent/schedules/tasks.ts"), "utf8"),
    /agentAdmission|lib\/billing/,
  );
  assert.match(scripts["test:agent"], /--import tsx/);
  // `{} as const` would make the key type `never`, and every read of the
  // catalog in the base components would then fail to compile.
  assert.match(
    catalog,
    /export const integrations: Record<string, Integration> = \{\};/,
  );
  assert.doesNotMatch(catalog, /\{\} as const/);
});

test("SETUP.md carries the notes of exactly the selected features", () => {
  const target = join(workspace(), "app");
  cli([
    target,
    "--yes",
    "--features",
    "blog",
    "--no-integrations",
    "--no-install",
    "--no-git",
    "--no-setup",
  ]);
  const setup = readFileSync(join(target, "SETUP.md"), "utf8");
  assert.match(setup, /## Feature notes/);
  assert.match(setup, /### Markdown blog/);
  // Forced features ship their notes without being selected.
  assert.match(setup, /### Agent sandbox/);
  assert.match(setup, /### Vercel Firewall/);
  assert.match(setup, /vercel firewall status/);
  assert.match(setup, /### Vercel Observability/);
  assert.match(setup, /vercel agent-runs list/);
  // Unselected features stay out.
  assert.doesNotMatch(setup, /### BotID on auth endpoints/);
  assert.doesNotMatch(setup, /### Stripe subscriptions/);
});

/* -------------------------------------------------------------------------- */

test("generation produces a coherent app", async () => {
  const target = join(workspace(), "acme");
  cli([
    target,
    "--yes",
    "--name",
    "acme",
    "--features",
    "blog,analytics,bot-protection,billing",
    "--integrations",
    "notion,github,google",
    "--connect-name",
    "acme",
    "--no-install",
    "--no-setup",
    "--no-git",
  ]);

  const manifest = JSON.parse(
    readFileSync(join(target, "package.json"), "utf8"),
  );
  assert.equal(manifest.name, "acme");
  assert.ok(manifest.dependencies.next);
  assert.ok(
    manifest.dependencies["@vercel/connect"],
    "integrations pulled its dependency",
  );
  assert.ok(manifest.dependencies.botid);
  assert.ok(manifest.dependencies["gray-matter"]);
  assert.ok(manifest.dependencies["@vercel/analytics"]);
  assert.equal(manifest.dependencies["@tanstack/react-table"], undefined);
  assert.ok(
    !Object.keys(manifest.dependencies).some((id) =>
      id.startsWith("@dnd-kit/"),
    ),
  );
  // The sandbox feature is forced even when --features omits it; it runs on
  // eve's vendored sandbox, so it adds no dependency of its own.
  assert.equal(manifest.dependencies["@vercel/sandbox"], undefined);
  assert.match(
    readFileSync(join(target, "agent/sandbox/sandbox.ts"), "utf8"),
    /defineSandbox/,
  );
  // Pruned from the reference app because nothing imports them.
  assert.equal(manifest.dependencies["@vercel/blob"], undefined);
  assert.equal(manifest.devDependencies["@playwright/test"], undefined);

  // Injections landed in the right files, sentinels included.
  const layout = readFileSync(join(target, "app/layout.tsx"), "utf8");
  assert.match(layout, /<Analytics \/>/);
  assert.match(layout, /from "@vercel\/analytics\/next"/);
  assert.match(layout, /ai-startup:begin app-scripts/);
  assert.match(layout, /Acme/, "the project title replaced the token");
  assert.doesNotMatch(layout, /__AI_STARTUP_/);

  const nextConfig = readFileSync(join(target, "next.config.ts"), "utf8");
  assert.match(nextConfig, /withEve\(nextConfig/);
  assert.doesNotMatch(nextConfig, /withBotId/);

  const route = readFileSync(
    join(target, "app/api/auth/[...all]/route.ts"),
    "utf8",
  );
  assert.match(route, /rejectAuthBots/);

  const landing = readFileSync(
    join(target, "app/(marketing)/page.tsx"),
    "utf8",
  );
  // The package site and example route must never shadow the starter homepage.
  assert.equal(existsSync(join(target, "app/(labs)")), false);
  assert.equal(existsSync(join(target, "public/docs")), false);
  assert.equal(manifest.dependencies["react-markdown"], undefined);
  assert.equal(manifest.dependencies["remark-gfm"], undefined);
  assert.equal(existsSync(join(target, "app/(marketing)/example")), false);
  assert.ok(existsSync(join(target, "components/marketing-home.tsx")));
  // The blog lives at /blog and in the nav; the homepage carries no post list.
  assert.doesNotMatch(landing, /LatestPosts|getAllPosts/);
  assert.equal(existsSync(join(target, "components/latest-posts.tsx")), false);
  const nav = readFileSync(join(target, "components/nav.tsx"), "utf8");
  assert.match(nav, /href="\/blog"[\s\S]*href="\/pricing"/);

  const sidebar = readFileSync(
    join(target, "components/app-sidebar.tsx"),
    "utf8",
  );
  assert.match(sidebar, /\/dashboard\/integrations/);
  assert.doesNotMatch(sidebar, /\/dashboard\/example/);
  assert.ok(!existsSync(join(target, "app/dashboard/example")));
  assert.match(sidebar, /\/dashboard\/billing/);
  assert.match(sidebar, /CreditCardIcon/);
  assert.ok(sidebar.includes("/dashboard/schedules"));
  assert.ok(existsSync(join(target, "app/dashboard/schedules/page.tsx")));
  assert.ok(
    readFileSync(join(target, "agent/schedules/tasks.ts"), "utf8").includes(
      "if (await agentAdmission(owner.id)) return null;",
    ),
  );

  // Billing: the paywall, the admission check, the env keys, the schema, and
  // the pricing section each land through their own anchor.
  assert.ok(manifest.dependencies.stripe);
  assert.match(manifest.scripts["test:billing"], /billing\.test\.mjs/);
  assert.match(
    readFileSync(join(target, "app/dashboard/layout.tsx"), "utf8"),
    /readSubscription\(session\.user\.id\)[\s\S]*redirect\("\/plans"\)/,
  );
  const channel = readFileSync(join(target, "agent/channels/eve.ts"), "utf8");
  assert.match(channel, /agentAdmission\(session\.user\.id\)/);
  assert.match(channel, /from "@\/lib\/billing\/usage"/);
  // A call cut off by Stop reports no usage, so billing meters every model
  // call before it is sent.
  const agent = readFileSync(join(target, "agent/agent.ts"), "utf8");
  assert.match(agent, /assistantModel\(/);
  assert.match(agent, /^ {4}meteredModel\(selection\)$/m);
  assert.match(agent, /from "@\/lib\/billing\/model"/);
  assert.match(
    readFileSync(join(target, "lib/env.ts"), "utf8"),
    /STRIPE_SECRET_KEY[\s\S]*STRIPE_WEBHOOK_SECRET/,
  );
  assert.match(
    readFileSync(join(target, "lib/db/schema/index.ts"), "utf8"),
    /export \{ agentUsage, subscription \} from "\.\/billing";/,
  );
  // drizzle-kit push skips any table its filter leaves out, so without this
  // the billing schema would never reach the database.
  assert.match(
    readFileSync(join(target, "drizzle.config.ts"), "utf8"),
    /tablesFilter: \[[^\]]*"subscription",\s*"agent_usage",[^\]]*\]/,
  );
  assert.match(landing, /<PricingSection \/>/);
  for (const file of [
    "app/api/billing/quota/route.ts",
    "lib/billing/plans.ts",
    "lib/billing/portal.ts",
    "components/downgrade-dialog.tsx",
    "app/plans/page.tsx",
    "app/(marketing)/pricing/page.tsx",
    "app/dashboard/billing/page.tsx",
    "app/api/billing/webhook/route.ts",
    "agent/hooks/usage.ts",
  ]) {
    assert.ok(existsSync(join(target, file)), `${file} was generated`);
  }
  assert.match(sidebar, /PlugIcon/);
  // Hoisted imports go after the whole import block. Landing inside one of the
  // base file's multi-line imports would be a syntax error the typechecker
  // catches far from here.
  for (const file of ["components/app-sidebar.tsx", "app/layout.tsx"]) {
    const source = readFileSync(join(target, file), "utf8");
    assert.doesNotMatch(
      source,
      /^import \{$\n^import /m,
      `${file} split an import`,
    );
  }

  // The catalog is the single source the page and the dynamic resolver read,
  // so each selected service carries both its connector UID and its MCP URL.
  const catalog = readFileSync(join(target, "lib/integrations.ts"), "utf8");
  for (const id of ["notion", "github", "google"]) {
    assert.match(
      catalog,
      new RegExp(`^  ${id}: \\{$[\\s\\S]*?^    url: "https://[^"]+",$`, "m"),
    );
    assert.match(catalog, new RegExp(`connector: "${id}/acme"`));
  }
  assert.doesNotMatch(catalog, /mcp\.stripe\.com/);

  // Environment handling.
  const envLocal = readFileSync(join(target, ".env.local"), "utf8");
  const secret = /^BETTER_AUTH_SECRET=([0-9a-f]{64})$/m.exec(envLocal);
  assert.ok(secret, "a 32-byte auth secret was generated");
  assert.equal(statSync(join(target, ".env.local")).mode & 0o777, 0o600);
  const envExample = readFileSync(join(target, ".env.example"), "utf8");
  assert.doesNotMatch(
    envExample,
    new RegExp(secret[1]),
    "no secret in .env.example",
  );

  const setup = readFileSync(join(target, "SETUP.md"), "utf8");
  assert.doesNotMatch(setup, new RegExp(secret[1]), "no secret in SETUP.md");
  assert.match(
    setup,
    /vercel connect create notion --connection-method mcp --name acme/,
  );
  assert.match(
    setup,
    /stripe prices create --product "<product-id>" --unit-amount 499/,
  );
  assert.match(setup, /vercel install stripe --name acme --no-env-pull/);
  assert.match(setup, /STRIPE_WEBHOOK_SECRET/);
  assert.match(
    setup,
    /^vercel connect create google --connection-method oauth --name acme --data @\.\.\/google-oauth\.json$/m,
    "google's OAuth client file is documented",
  );
  // The curated `github` connector publishes no connection methods, and
  // passing the flag to it is rejected rather than ignored.
  assert.match(setup, /^vercel connect create github --name acme$/m);

  const state = JSON.parse(
    readFileSync(join(target, ".ai-startup.json"), "utf8"),
  );
  assert.deepEqual(state.connections, ["github", "google", "notion"]);

  // Files that must never ship.
  assert.equal(readdirSync(target).includes("node_modules"), false);
  assert.equal(readdirSync(target).includes(".vercel"), false);
  assert.ok(readFileSync(join(target, ".gitignore"), "utf8").includes(".env*"));
});

test("generation refuses a directory that already has files", async () => {
  const target = join(workspace(), "occupied");
  await mkdir(target, { recursive: true });
  writeFileSync(join(target, "keep-me.txt"), "mine\n");
  try {
    cli([target, "--yes", "--no-install", "--no-setup"]);
    assert.fail("expected a non-zero exit");
  } catch (error) {
    assert.equal(error.status, 1);
    assert.match(error.stdout, /already contains/);
  }
  assert.deepEqual(readdirSync(target), ["keep-me.txt"]);
  assert.equal(readFileSync(join(target, "keep-me.txt"), "utf8"), "mine\n");
});

test("the walkthrough and SETUP.md print the same connector commands", () => {
  const target = join(workspace(), "same");
  cli([
    target,
    "--yes",
    "--name",
    "same",
    "--all-integrations",
    "--connect-name",
    "same",
    "--no-install",
    "--no-setup",
    "--no-git",
  ]);
  const setup = readFileSync(join(target, "SETUP.md"), "utf8");
  const walkthrough = flattenCommands(
    cli(["setup", target, "--yes", "--dry-run"]),
  );

  // Two code paths build these, and a connector created with the wrong flags
  // fails at the Vercel API rather than here. The walkthrough wraps flags
  // onto their own lines, so the comparison ignores that wrapping.
  for (const line of setup.split("\n")) {
    if (!line.startsWith("vercel connect create")) continue;
    assert.ok(
      walkthrough.includes(line),
      `the walkthrough does not offer the documented command:\n  ${line}`,
    );
  }
});

test("setup refuses to run outside a generated project", () => {
  const root = workspace();
  try {
    cli(["setup", root]);
    assert.fail("expected a non-zero exit");
  } catch (error) {
    assert.equal(error.status, 1);
    assert.match(error.stdout, /No \.ai-startup\.json/);
  }
});

test("setup --dry-run describes every step without running one", () => {
  const target = join(workspace(), "acme");
  cli([
    target,
    "--yes",
    "--no-install",
    "--no-setup",
    "--no-git",
    "--name",
    "rocket",
    "--integrations",
    "notion",
  ]);
  const output = cli(["setup", target, "--dry-run", "--yes"]);
  assert.match(output, /Dry run/);
  // The Vercel project and its database take the chosen name, not the
  // directory's.
  assert.match(output, /vercel link --project rocket/);
  assert.match(output, /vercel install neon --name rocket --no-env-pull/);
  assert.doesNotMatch(output, /--project acme|--name acme/);
  assert.match(output, /vercel connect create notion/);
  assert.match(output, /Creates a Notion connector named notion\//);
  assert.match(output, /Attaches notion\//);
  assert.match(output, /vercel deploy/);
  // Billing is opt-in: a default selection has no Stripe steps, no paywall,
  // and none of the billing components.
  assert.doesNotMatch(output, /stripe/i);
  assert.doesNotMatch(
    readFileSync(join(target, "drizzle.config.ts"), "utf8"),
    /agent_usage|"subscription"/,
  );
  assert.doesNotMatch(
    readFileSync(join(target, "agent/agent.ts"), "utf8"),
    /billing|meteredModel/,
  );
  assert.doesNotMatch(
    readFileSync(join(target, "app/dashboard/layout.tsx"), "utf8"),
    /\/plans/,
  );
  assert.equal(
    JSON.parse(readFileSync(join(target, "package.json"), "utf8")).dependencies
      .stripe,
    undefined,
  );
  assert.doesNotMatch(
    readFileSync(join(target, "components/nav.tsx"), "utf8"),
    /\/pricing/,
  );
  for (const file of [
    "components/plan-picker.tsx",
    "components/downgrade-dialog.tsx",
    "components/pricing-section.tsx",
    "app/(marketing)/pricing",
    "app/api/billing/quota",
    "lib/billing",
  ]) {
    assert.equal(existsSync(join(target, file)), false, `${file} leaked`);
  }
  // Nothing was linked, provisioned, or deployed.
  assert.equal(readdirSync(target).includes(".vercel"), false);
});

test("setup --dry-run with billing prints the Stripe steps in order and runs none", () => {
  const target = join(workspace(), "acme");
  cli([
    target,
    "--yes",
    "--no-install",
    "--no-setup",
    "--no-git",
    "--no-integrations",
    "--features",
    "billing,deploy",
  ]);
  const output = cli(["setup", target, "--dry-run", "--yes"]);
  const flat = flattenCommands(output);
  const at = (pattern) => {
    const index = flat.search(pattern);
    assert.notEqual(index, -1, `${pattern} was not printed`);
    return index;
  };
  const install = at(/vercel install stripe --name acme --no-env-pull/);
  const pull = at(/vercel env pull \.env\.local/);
  const catalog = at(
    /stripe prices list --lookup-keys pro_monthly --active=true/,
  );
  const webhook = at(/stripe webhook_endpoints create/);
  const deploy = at(/vercel deploy/);
  assert.ok(install < pull, "Stripe is connected before the env pull");
  assert.ok(pull < catalog, "prices need the pulled key");
  assert.ok(catalog < webhook && webhook < deploy);
  assert.match(
    flat,
    /stripe prices create --product "<product-id>" --unit-amount 1999/,
  );
  assert.match(output, /tagged pro_monthly/);
  assert.match(output, /\$4\.99 monthly price/);
  assert.match(output, /Prints the signing secret/);
  assert.match(flat, /stripe listen --print-secret/);
  assert.match(
    flat,
    /vercel env add STRIPE_WEBHOOK_SECRET --environment production --sensitive/,
  );
  // No secret value could have been printed: none exists in this project.
  assert.doesNotMatch(output, /sk_(test|live)_[A-Za-z0-9]{8,}/);
  assert.equal(readdirSync(target).includes(".vercel"), false);
  // The placeholder from .env.example is still in place: no secret was fetched.
  assert.match(
    readFileSync(join(target, ".env.local"), "utf8"),
    /^STRIPE_WEBHOOK_SECRET=whsec_\.\.\.$/m,
  );
});

test("list --json is the catalog, and nothing else, on stdout", () => {
  const catalog = JSON.parse(cli(["list", "--json"]));
  const byId = Object.fromEntries(
    catalog.features.map((feature) => [feature.id, feature]),
  );
  assert.equal(byId["agent-sandbox"].selection, "always");
  assert.equal(byId.integrations.selection, "implied");
  assert.equal(byId.billing.selection, "optional");
  assert.equal(byId["dashboard-example"], undefined);
  assert.ok(!catalog.defaultFeatures.includes("dashboard-example"));
  assert.ok(!catalog.defaultFeatures.includes("billing"));
  assert.ok(catalog.defaultFeatures.includes("blog"));
  const neon = byId["neon-database"].setup.find((step) => step.id === "neon");
  assert.equal(neon.needsBrowser, true);
  const google = catalog.integrations.find((entry) => entry.id === "google");
  assert.equal(google.byoOAuth, true);
});

test("setup --json keeps narration on stderr and reports outcomes on stdout", () => {
  const target = join(workspace(), "app");
  cli([
    target,
    "--yes",
    "--integrations",
    "notion",
    "--no-install",
    "--no-git",
    "--no-setup",
  ]);
  const report = JSON.parse(
    cli(["setup", target, "--dry-run", "--json"], {
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  assert.equal(report.ok, true);
  assert.equal(report.dryRun, true);
  const ids = report.outcomes.map((outcome) => outcome.id);
  for (const id of ["vercel-link", "neon", "db-push", "connect:notion"]) {
    assert.ok(ids.includes(id), `${id} is reported`);
  }
});

test("the skill's catalog reference matches the CLI", () => {
  execFileSync(
    process.execPath,
    [join(cliRoot, "scripts", "sync-skill.mjs"), "--check"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
});

test("no env file other than .env.example ships in the templates", () => {
  const walkAll = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? walkAll(join(dir, entry.name))
        : [join(dir, entry.name)],
    );
  const leaked = walkAll(join(cliRoot, "templates")).filter((path) => {
    const name = path.split("/").at(-1);
    return /^(\.|dot-)env/.test(name) && name !== ".env.example";
  });
  assert.deepEqual(leaked, []);
});
