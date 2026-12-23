// Runs against the installed npm tarball. Keep this portable across Windows,
// macOS and Linux, including Node versions older than the workspace tooling.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const bin = resolve(process.argv[2]);
const cwd = mkdtempSync(join(tmpdir(), "ai startup "));
try {
  const cli = (...args) =>
    execFileSync(process.execPath, [bin, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  assert.match(cli("--help"), /doctor/);
  const selections = [
    "create",
    "team",
    "--mode",
    "internal",
    "--package-manager",
    "pnpm",
    "--integrations",
    "github,notion",
    "--yes",
  ];
  const preview = JSON.parse(cli(...selections, "--json", "--summary"));
  assert.equal(existsSync(join(cwd, "team")), false);
  assert.equal(preview.cliVersion, cli("--version").trim());
  assert.deepEqual(preview.sharedSkills, [
    "meeting-prep",
    "project-handoff",
    "weekly-update",
  ]);
  assert.deepEqual(preview.requiresUserAction, ["workspace-owner"]);
  assert.deepEqual(preview.mayRequireUserAction, ["neon"]);
  assert.equal(preview.generated, undefined);
  assert.equal(preview.packageJson, undefined);
  const created = cli(...selections, "--no-install", "--no-setup", "--no-git");
  assert.ok(created.includes(`Wrote ${preview.fileCount} files`));
  const plan = JSON.parse(cli("setup", "team", "--json", "--dry-run", "--yes"));
  const agentPlan = JSON.parse(cli("setup", "team", "--agent", "--dry-run"));
  assert.equal(agentPlan.status, "preview");
  assert.deepEqual(
    agentPlan.outcomes.map((step) => step.id),
    preview.setup.map((step) => step.id),
  );
  assert.deepEqual(
    plan.outcomes.map(({ id, title }) => ({ id, title })),
    preview.setup,
  );
  assert.deepEqual(
    preview.setup.map((step) => step.id),
    [
      "preflight",
      "vercel-link",
      "neon",
      "env-pull",
      "db-push",
      "gateway-models",
      "connect:github",
      "attach:github",
      "connect:notion",
      "attach:notion",
      "env-upload",
      "deploy",
    ],
  );
  assert.doesNotMatch(
    readFileSync(join(cwd, "team", "SETUP.md"), "utf8"),
    /Deploy a preview/,
  );
  assert.ok(!existsSync(join(cwd, "team", ".vercel")));
  assert.ok(existsSync(join(cwd, "team", "scripts/workspace-owner.ts")));
  assert.ok(
    existsSync(join(cwd, "team", "agent/skills/weekly-update/SKILL.md")),
  );
  assert.ok(existsSync(join(cwd, "team", "agent/channels/skills.ts")));
  assert.ok(!existsSync(join(cwd, "team", "app/dashboard/activity")));
  assert.ok(!existsSync(join(cwd, "team", "agent/tools/workspace_draft.ts")));
  assert.ok(!existsSync(join(cwd, "team", "app/(marketing)")));
  const channel = JSON.parse(
    cli("add", "--dir", "team", "channel/slack", "--json"),
  );
  assert.deepEqual(channel.added.eve, ["channel/slack"]);
  for (const manager of ["npm", "pnpm", "yarn", "bun"]) {
    const name = `demo-${manager}`;
    cli(
      "create",
      name,
      "--yes",
      "--no-install",
      "--no-setup",
      "--no-git",
      "--package-manager",
      manager,
    );
    const root = join(cwd, name);
    assert.equal(
      JSON.parse(readFileSync(join(root, "package.json"), "utf8")).engines.node,
      ">=24",
    );
    assert.ok(existsSync(join(root, "scripts/check-db.mjs")));
    assert.equal(
      JSON.parse(readFileSync(join(root, ".ai-startup.json"), "utf8"))
        .packageManager,
      manager,
    );
    const additions = [
      "add",
      "--dir",
      name,
      "--pages",
      "about,dashboard/reports",
      "--integrations",
      "google",
    ];
    assert.deepEqual(
      JSON.parse(cli(...additions, "--json")).added.connections,
      ["google"],
    );
    cli(...additions, "--yes", "--no-install");
    assert.ok(existsSync(join(root, "app/dashboard/reports/page.tsx")));
    assert.deepEqual(JSON.parse(cli(...additions, "--json")).files, []);
    const plan = JSON.parse(cli("setup", name, "--dry-run", "--json"));
    assert.equal(plan.ok, true);
    assert.ok(plan.outcomes.some((step) => step.id === "db-push"));
    assert.ok(!existsSync(join(root, ".vercel")));
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
