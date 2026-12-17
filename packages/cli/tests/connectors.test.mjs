// `vercel connect list` without `--all-projects` returns only connectors already
// attached to the linked project, and `connect create` never attaches. A setup
// that trusted either re-created connectors that existed (409) and left every
// one it did create unusable by the project. These tests pin the parsing and
// argv the fixed walkthrough relies on.

import assert from "node:assert/strict";
import { test } from "node:test";

const {
  attachArgv,
  catalogConnectorUid,
  parseConnectorPage,
  rewriteCatalogConnector,
  scopeArgs,
} = await import("../src/setup/vercel.ts");

const link = {
  projectId: "prj_exampleProjectId0000000000",
  orgId: "team_exampleTeamId000000",
  projectName: "my-startup-test",
};

/** The CLI prints progress lines before the JSON document on the same stream. */
const listing = `<claude-code-hint v="1" type="plugin" value="vercel@claude-plugins-official" />
Fetching connectors…
${JSON.stringify({
  cursor: "cursor_2",
  pagination: { next: "cursor_2" },
  connectors: [
    {
      uid: "notion/my-startup",
      id: "scl_1",
      name: "my-startup-notion",
      type: "oauth",
      projects: [],
      hasMoreProjects: false,
    },
    {
      uid: "vercel/my-startup",
      id: "scl_2",
      name: "my-startup-vercel",
      type: "oauth",
      projects: [{ id: link.projectId, name: link.projectName }],
      hasMoreProjects: false,
    },
    { name: "no uid, skipped" },
  ],
})}`;

test("a connector page is read past the progress lines, with attachments and its cursor", () => {
  assert.deepEqual(parseConnectorPage(listing), {
    connectors: [
      { uid: "notion/my-startup", projectIds: [] },
      { uid: "vercel/my-startup", projectIds: [link.projectId] },
    ],
    next: "cursor_2",
  });
  assert.equal(
    parseConnectorPage('{"connectors": [], "pagination": {"next": null}}')
      ?.next,
    null,
  );
});

// An empty answer would make setup re-create every connector the team has.
test("output that is not a connector list reads as unknown, not as empty", () => {
  assert.equal(parseConnectorPage("Error: not logged in"), null);
  assert.equal(parseConnectorPage("{ not json"), null);
  assert.equal(parseConnectorPage('{"connectors": "nope"}'), null);
});

test("one integration's connector is read and rewritten without touching the others", () => {
  const source = `export const integrations = {
  notion: {
    name: "Notion",
    url: "https://mcp.notion.com/mcp",
    connector: "notion/acme",
  },
  github: {
    name: "GitHub",
    connector: "github/acme",
  },
};`;
  assert.equal(catalogConnectorUid(source, "github"), "github/acme");
  assert.equal(catalogConnectorUid(source, "stripe"), null);
  const next = rewriteCatalogConnector(source, "github", "github/acme-2");
  assert.equal(catalogConnectorUid(next, "github"), "github/acme-2");
  assert.equal(catalogConnectorUid(next, "notion"), "notion/acme");
  assert.equal(rewriteCatalogConnector(source, "stripe", "stripe/x"), null);
});

test("attach names the linked project and team explicitly", () => {
  assert.deepEqual(attachArgv("notion/my-startup", link), [
    "connect",
    "attach",
    "notion/my-startup",
    "--project",
    link.projectId,
    "--yes",
    "--scope",
    link.orgId,
  ]);
});

test("no link means no scope flag", () => {
  assert.deepEqual(scopeArgs(null), []);
  assert.deepEqual(scopeArgs(link), ["--scope", link.orgId]);
});

/* -------------------------------------------------------------------------- */
/* The connector step against a fake `vercel` on PATH                         */

const {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  chmodSync,
} = await import("node:fs");
const { tmpdir } = await import("node:os");
const { delimiter, join } = await import("node:path");
const { stepConnectors } = await import("../src/setup/walkthrough.ts");
const { renderIntegrationsCatalog } = await import("../src/engine/plan.ts");
const { connections: connectionCatalog } = await import(
  "../src/catalog/connections.ts"
);

// Answers `connect list` from a scenario file (one JSON document per cursor),
// prints the UID the scenario says `connect create` made, and logs every argv.
const FAKE_VERCEL = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const scenario = JSON.parse(readFileSync(process.env.FAKE_VERCEL_SCENARIO, "utf8"));
const argv = process.argv.slice(2);
appendFileSync(process.env.FAKE_VERCEL_LOG, JSON.stringify(argv) + "\\n");
const [command, sub, target] = argv;
if (command === "connect" && sub === "list") {
  if (scenario.listFails) {
    process.stdout.write(JSON.stringify({ status: "error", reason: "login_required" }));
    process.exit(1);
  }
  const at = argv.indexOf("--next");
  const created = existsSync(process.env.FAKE_VERCEL_SCENARIO + ".created");
  const pages = (created && scenario.afterCreate) || scenario.pages;
  const page = pages[at === -1 ? "" : argv[at + 1]];
  process.stderr.write("Fetching connectors…\\n");
  process.stdout.write(JSON.stringify({
    connectors: page.connectors,
    cursor: page.next,
    pagination: { next: page.next },
  }));
  process.exit(0);
}
if (command === "connect" && sub === "create") {
  const name = argv[argv.indexOf("--name") + 1];
  const uid = (scenario.created ?? {})[target] ?? target + "/" + name;
  writeFileSync(process.env.FAKE_VERCEL_SCENARIO + ".created", "");
  // Ctrl+C while the CLI still waits on a browser step that already finished.
  if ((scenario.cancel ?? []).includes(target)) process.kill(process.pid, "SIGINT");
  else {
    if (!(scenario.silent ?? []).includes(target)) {
      process.stderr.write("> Created connector " + uid + "\\n");
    }
    process.exit(0);
  }
}
process.exit(0);
`;

function connector(uid, attached) {
  return {
    uid,
    id: `scl_${uid}`,
    name: uid,
    type: "oauth",
    projects: attached ? [{ id: link.projectId, name: link.projectName }] : [],
    hasMoreProjects: false,
  };
}

function fakeVercel(t, scenario) {
  const root = mkdtempSync(join(tmpdir(), "ai-startup-connectors-"));
  const bin = join(root, "bin");
  const app = join(root, "app");
  mkdirSync(bin);
  mkdirSync(join(app, "lib"), { recursive: true });
  writeFileSync(join(bin, "vercel"), FAKE_VERCEL);
  chmodSync(join(bin, "vercel"), 0o755);
  const scenarioPath = join(root, "scenario.json");
  const logPath = join(root, "argv.log");
  const setScenario = (next) =>
    writeFileSync(scenarioPath, JSON.stringify(next));
  setScenario(scenario);
  writeFileSync(logPath, "");
  const saved = {
    PATH: process.env.PATH,
    FAKE_VERCEL_SCENARIO: process.env.FAKE_VERCEL_SCENARIO,
    FAKE_VERCEL_LOG: process.env.FAKE_VERCEL_LOG,
  };
  process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;
  process.env.FAKE_VERCEL_SCENARIO = scenarioPath;
  process.env.FAKE_VERCEL_LOG = logPath;
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
  const ids = ["notion", "github"];
  writeFileSync(
    join(app, "lib/integrations.ts"),
    renderIntegrationsCatalog(ids, { connectionCatalog, connectName: "acme" }),
  );
  return {
    app,
    setScenario,
    catalog: () => readFileSync(join(app, "lib/integrations.ts"), "utf8"),
    calls: () =>
      readFileSync(logPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    run: async () => {
      const context = {
        cwd: app,
        assumeYes: true,
        dryRun: false,
        outcomes: [],
        stopped: false,
        projectName: "acme",
        link,
      };
      await stepConnectors(context, {
        root: app,
        projectName: "acme",
        connectName: "acme",
        packageManager: "pnpm",
        features: ["integrations"],
        connections: ids,
      });
      return context.outcomes;
    },
  };
}

const creates = (calls) =>
  calls.filter(([command, sub]) => command === "connect" && sub === "create");

test("a failed connector listing fails the step and creates nothing", async (t) => {
  const vercel = fakeVercel(t, { listFails: true });

  const outcomes = await vercel.run();

  assert.deepEqual(creates(vercel.calls()), []);
  assert.deepEqual(
    outcomes.map(({ id, status }) => [id, status]),
    [
      ["connect:notion", "failed"],
      ["connect:github", "failed"],
    ],
  );
});

test("every page of the connector listing is read before anything is created", async (t) => {
  const vercel = fakeVercel(t, {
    pages: {
      "": { connectors: [connector("notion/acme", true)], next: "cursor_2" },
      cursor_2: { connectors: [connector("github/acme", true)], next: null },
    },
  });

  const outcomes = await vercel.run();

  assert.deepEqual(creates(vercel.calls()), []);
  assert.ok(
    vercel.calls().some((argv) => argv.join(" ").includes("--next cursor_2")),
  );
  assert.deepEqual(
    outcomes.map(({ id, status }) => [id, status]),
    [
      ["connect:notion", "already"],
      ["attach:notion", "already"],
      ["connect:github", "already"],
      ["attach:github", "already"],
    ],
  );
});

test("a connector created under another UID is written into lib/integrations.ts", async (t) => {
  const empty = { pages: { "": { connectors: [], next: null } } };
  const vercel = fakeVercel(t, {
    ...empty,
    created: { notion: "notion/acme-2" },
  });

  const outcomes = await vercel.run();

  const catalog = vercel.catalog();
  assert.match(catalog, /connector: "notion\/acme-2"/);
  assert.doesNotMatch(catalog, /connector: "notion\/acme"[^-]/);
  assert.match(catalog, /connector: "github\/acme"/);
  const attaches = vercel
    .calls()
    .filter(([command, sub]) => command === "connect" && sub === "attach")
    .map((argv) => argv[2]);
  assert.deepEqual(attaches, ["notion/acme-2", "github/acme"]);
  const notion = outcomes.find(({ id }) => id === "connect:notion");
  assert.equal(notion?.status, "done");
  assert.match(notion?.detail ?? "", /notion\/acme-2/);

  // The re-run recognises the connector the catalog now names.
  vercel.setScenario({
    pages: {
      "": {
        connectors: [
          connector("github/acme", true),
          connector("notion/acme-2", true),
        ],
        next: null,
      },
    },
  });
  const before = creates(vercel.calls()).length;
  const rerun = await vercel.run();
  assert.equal(creates(vercel.calls()).length, before);
  assert.deepEqual(
    rerun.map(({ id, status }) => [id, status]),
    [
      ["connect:notion", "already"],
      ["attach:notion", "already"],
      ["connect:github", "already"],
      ["attach:github", "already"],
    ],
  );
});

const attaches = (calls) =>
  calls
    .filter(([command, sub]) => command === "connect" && sub === "attach")
    .map((argv) => argv[2]);

test("a create that names no UID never adopts a connector that was already there", async (t) => {
  const pages = {
    "": { connectors: [connector("notion/old", false)], next: null },
  };
  const vercel = fakeVercel(t, {
    pages,
    afterCreate: pages,
    silent: ["notion"],
  });

  const outcomes = await vercel.run();

  const catalog = vercel.catalog();
  assert.doesNotMatch(catalog, /notion\/old/);
  assert.match(catalog, /connector: "notion\/acme"/);
  assert.ok(!attaches(vercel.calls()).includes("notion/old"));
  assert.ok(!attaches(vercel.calls()).some((uid) => uid.startsWith("notion/")));
  const notion = outcomes.find(({ id }) => id === "connect:notion");
  assert.equal(notion?.status, "failed");
  assert.doesNotMatch(notion?.detail ?? "", /notion\/old/);
});

test("a create that names no UID adopts the one connector it added", async (t) => {
  const vercel = fakeVercel(t, {
    pages: {
      "": { connectors: [connector("notion/old", false)], next: null },
    },
    afterCreate: {
      "": {
        connectors: [
          connector("notion/old", false),
          connector("notion/acme-2", false),
        ],
        next: null,
      },
    },
    silent: ["notion"],
  });

  await vercel.run();

  assert.match(vercel.catalog(), /connector: "notion\/acme-2"/);
  assert.deepEqual(attaches(vercel.calls()).slice(0, 1), ["notion/acme-2"]);
});

test("a create cancelled after the browser step finished is recognised and attached", async (t) => {
  const vercel = fakeVercel(t, {
    pages: {
      "": { connectors: [connector("notion/old", false)], next: null },
    },
    afterCreate: {
      "": {
        connectors: [
          connector("notion/old", false),
          connector("notion/acme", false),
        ],
        next: null,
      },
    },
    cancel: ["notion"],
  });

  const outcomes = await vercel.run();

  assert.match(vercel.catalog(), /connector: "notion\/acme"/);
  assert.deepEqual(attaches(vercel.calls()).slice(0, 1), ["notion/acme"]);
  const notion = outcomes.find(({ id }) => id === "connect:notion");
  assert.equal(notion?.status, "done");
});

test("a create cancelled before anything was made is skipped and nothing is adopted", async (t) => {
  const pages = {
    "": { connectors: [connector("notion/old", false)], next: null },
  };
  const vercel = fakeVercel(t, {
    pages,
    afterCreate: pages,
    cancel: ["notion"],
  });

  const outcomes = await vercel.run();

  assert.doesNotMatch(vercel.catalog(), /notion\/old/);
  assert.ok(!attaches(vercel.calls()).some((uid) => uid.startsWith("notion/")));
  const notion = outcomes.find(({ id }) => id === "connect:notion");
  assert.deepEqual([notion?.status, notion?.detail], ["skipped", "cancelled"]);
});

test("the CLI catalog and the reference app name the same MCP URLs", async () => {
  const { integrations } = await import(
    "../../../examples/reference-app/lib/integrations.ts"
  );
  for (const [id, entry] of Object.entries(integrations)) {
    assert.equal(connectionCatalog[id]?.mcpUrl, entry.url, id);
  }
});
