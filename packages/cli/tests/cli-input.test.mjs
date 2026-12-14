// What the CLI does with input it did not expect: free-text titles, bad flag
// values, typos, and runs with no terminal. Every case spawns the built bin
// with no TTY, the way a script or a coding agent runs it; only `vercel` and
// the package manager are faked, on PATH.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bin = join(cliRoot, "bin", "ai-startup.mjs");

const owned = [];
function workspace() {
  const directory = mkdtempSync(join(tmpdir(), "ai-startup-input-"));
  owned.push(directory);
  return directory;
}
after(() => {
  for (const directory of owned)
    rmSync(directory, { recursive: true, force: true });
});

/** Runs the bin with no TTY and returns its exit status and output. */
function cli(args, { cwd, env = {} } = {}) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", CI: "1", ...env },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    stdout: result.stdout,
  };
}

const quiet = ["--yes", "--no-install", "--no-git", "--no-setup"];

test("next steps preserve nested, quoted and absolute destinations", () => {
  const cwd = workspace();
  const absolute = join(cwd, "absolute");
  for (const [target, expected] of [
    ["apps/demo", "./apps/demo"],
    ["./apps/other", "./apps/other"],
    ["my team's/app", "'./my team'\\''s/app'"],
    [absolute, absolute],
  ]) {
    const result = cli([target, ...quiet], { cwd });
    assert.equal(result.status, 0, result.output);
    assert.ok(result.output.includes(`cd ${expected}`), result.output);
  }
});

function generate(target, extra = []) {
  const result = cli([target, ...quiet, ...extra]);
  assert.equal(result.status, 0, result.output);
  return target;
}

/** A directory of shell scripts standing in for real binaries. */
function fakeBin(scripts) {
  const directory = workspace();
  for (const [name, body] of Object.entries(scripts)) {
    const path = join(directory, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  }
  return directory;
}

function sourceFiles(root) {
  const found = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(path));
    else if (/\.(tsx?|mts)$/.test(entry.name)) found.push(path);
  }
  return found;
}

/* ---- row 4: input hardening ----------------------------------------------- */

test("a quoted --title is escaped, so every generated source still parses", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal ${…} is part of what the title must survive.
  const title = 'Acme "Labs" <beta> {x} `y` </script> ${z} \\ end';
  const target = generate(join(workspace(), "acme"), [
    "--title",
    title,
    "--no-integrations",
  ]);

  const broken = [];
  for (const file of sourceFiles(target)) {
    const { diagnostics } = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.Preserve },
    });
    if (diagnostics.length > 0) broken.push(file.slice(target.length));
  }
  assert.deepEqual(broken, []);

  const literal = JSON.stringify(title);
  assert.ok(
    readFileSync(join(target, "app/layout.tsx"), "utf8").includes(
      `const title = ${literal};`,
    ),
  );
  assert.ok(
    readFileSync(join(target, "components/nav.tsx"), "utf8").includes(
      `{${literal}}`,
    ),
  );
  const setup = readFileSync(join(target, "SETUP.md"), "utf8");
  assert.match(setup, /^# Setup — Acme "Labs" \\<beta\\> \\\{x\\\} \\`y\\`/m);
});

test("--package-manager outside pnpm, npm, yarn, bun is refused", () => {
  const cwd = workspace();
  const result = cli(["acme", "--package-manager", "foo", "--dry-run"], {
    cwd,
  });
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /--package-manager must be one of pnpm, npm/);
});

test("--connect-name gets the same check as the prompt", () => {
  const cwd = workspace();
  const result = cli(
    [
      "acme",
      ...quiet,
      "--integrations",
      "github",
      "--connect-name",
      "bad name!",
    ],
    { cwd },
  );
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /letters, digits, dot, dash, and underscore/);
  assert.equal(existsSync(join(cwd, "acme")), false);
});

test("repeated --features and --integrations add up instead of replacing", () => {
  const result = cli([
    join(workspace(), "acme"),
    "--json",
    "--features",
    "blog",
    "--features",
    "analytics",
    "--integrations",
    "notion",
    "--integrations=github",
  ]);
  assert.equal(result.status, 0, result.output);
  const plan = JSON.parse(result.stdout);
  assert.ok(plan.features.includes("blog"), plan.features.join(","));
  assert.ok(plan.features.includes("analytics"), plan.features.join(","));
  assert.deepEqual(plan.connections, ["github", "notion"]);
});

test("ai-startup setpu is a typo, not a directory to generate into", () => {
  const cwd = workspace();
  const result = cli(["setpu", "--yes", "--no-install"], { cwd });
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /Did you mean `ai-startup setup`\?/);
  assert.deepEqual(readdirSync(cwd), []);

  // Path-shaped and unrelated names are still destinations.
  assert.equal(cli(["./setpu", "--dry-run"], { cwd }).status, 0);
  assert.equal(cli(["acme-labs", "--dry-run"], { cwd }).status, 0);
});

test("without a terminal or --yes, create writes nothing and names --yes", () => {
  const cwd = workspace();
  const result = cli(["acme", "--no-install"], { cwd });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /--yes/);
  assert.deepEqual(readdirSync(cwd), []);
});

/* ---- row 5: setup flow exits ------------------------------------------- */

test("--yes picks the integrations the prompt pre-ticks", () => {
  const plan = JSON.parse(
    cli([join(workspace(), "acme"), "--yes", "--json"]).stdout,
  );
  assert.deepEqual(plan.connections, ["github", "notion", "vercel"]);
  const catalog = JSON.parse(cli(["list", "--json"]).stdout);
  assert.deepEqual([...catalog.defaultIntegrations].sort(), plan.connections);
});

test("the generated .env.local carries no placeholder DATABASE_URL", () => {
  const target = generate(join(workspace(), "acme"), ["--no-integrations"]);
  const envLocal = readFileSync(join(target, ".env.local"), "utf8");
  assert.doesNotMatch(envLocal, /^DATABASE_URL=/m);
  assert.match(envLocal, /^# DATABASE_URL=/m);
  // A value with a usable local default stays active.
  assert.match(envLocal, /^BETTER_AUTH_URL=http:\/\/localhost:3000$/m);
  assert.equal(statSync(join(target, ".env.local")).mode & 0o777, 0o600);
});

test("setup --yes with nothing connected skips the schema push", () => {
  const target = generate(join(workspace(), "acme"), [
    "--no-integrations",
    "--features",
    "none",
  ]);
  const log = join(workspace(), "vercel.log");
  const path = fakeBin({
    vercel: `echo "$@" >> "${log}"\ncase "$1" in --version) echo 69.0.0;; *) exit 1;; esac`,
  });
  const result = cli(["setup", target, "--yes", "--json"], {
    env: { PATH: `${path}:${process.env.PATH}` },
  });
  const report = JSON.parse(result.stdout);
  const push = report.outcomes.find((outcome) => outcome.id === "db-push");
  assert.equal(push?.status, "skipped", result.output);
  assert.equal(push?.detail, "DATABASE_URL missing");
});

test("setup with no terminal and no --yes is a one-line error, not a crash", () => {
  const target = generate(join(workspace(), "acme"), ["--no-integrations"]);
  const result = cli(["setup", target]);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /needs a terminal.*--yes/);
  assert.doesNotMatch(result.output, /Unexpected failure|\n\s+at /);
});

test("create --setup exits 1 when setup fails", () => {
  // No `vercel` on PATH and an `npm` that cannot install it: the first setup
  // step fails.
  const path = fakeBin({ npm: "exit 1" });
  const cwd = workspace();
  const result = cli(
    [
      "acme",
      "--yes",
      "--no-install",
      "--no-git",
      "--setup",
      "--package-manager",
      "npm",
      "--no-integrations",
    ],
    { cwd, env: { PATH: path } },
  );
  assert.match(result.output, /FAILED|failed/);
  assert.equal(result.status, 1, result.output);
  assert.ok(existsSync(join(cwd, "acme", "package.json")));
});

test("a vercel login that leaves you signed out stops the Vercel steps", async () => {
  const target = generate(join(workspace(), "acme"), [
    "--no-integrations",
    "--features",
    "none",
  ]);
  const log = join(workspace(), "vercel.log");
  // `login` exits 0 without signing in, as an abandoned device flow does.
  const path = fakeBin({
    vercel: `echo "$@" >> "${log}"\ncase "$1" in --version|login) echo ok;; *) exit 1;; esac`,
  });
  const previousPath = process.env.PATH;
  process.env.PATH = `${path}:${previousPath}`;

  const { setPromptStreams } = await import("../src/tui/prompt.ts");
  const { narrateToStderr } = await import("../src/tui/output.ts");
  const { readProjectState, runWalkthrough } = await import(
    "../src/setup/walkthrough.ts"
  );
  narrateToStderr();
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  output.isTTY = true;
  output.columns = 80;
  output.resume();
  const restore = setPromptStreams({ input, output });
  // Accept every prompt: before the fix, that runs `vercel link`.
  const enter = setInterval(() => input.write("\r"), 50);
  try {
    const outcomes = await runWalkthrough({
      state: readProjectState(target),
      assumeYes: false,
      dryRun: false,
    });
    const calls = readFileSync(log, "utf8").trim().split("\n");
    assert.ok(calls.includes("login"), calls.join(" | "));
    assert.equal(
      calls.some((call) => call.startsWith("link")),
      false,
      calls.join(" | "),
    );
    const link = outcomes.find((outcome) => outcome.id === "vercel-link");
    assert.equal(link?.status, "skipped");
    assert.equal(link?.detail, "not signed in");
  } finally {
    clearInterval(enter);
    setPromptStreams(restore);
    process.env.PATH = previousPath;
  }
});

test("the plan's file count matches the files written", () => {
  const target = join(workspace(), "counted");
  const result = cli([target, ...quiet]);
  assert.equal(result.status, 0, result.output);
  const planned = Number(result.output.match(/Files\s+(\d+)/)?.[1]);
  const wrote = Number(result.output.match(/Wrote (\d+) files/)?.[1]);
  const onDisk = readdirSync(target, { recursive: true }).filter((entry) =>
    statSync(join(target, entry)).isFile(),
  ).length;
  assert.equal(wrote, onDisk);
  assert.equal(planned, onDisk);
});

// In the live run `vercel connect create` kept waiting after the browser flow
// had finished. Stopping it recorded the connector as skipped, and a retry
// would have tried to create it again.
test("a create that fails after the connector exists records it as done and attaches it", () => {
  const target = generate(join(workspace(), "acme"), [
    "--features",
    "none",
    "--integrations",
    "github",
  ]);
  mkdirSync(join(target, ".vercel"));
  writeFileSync(
    join(target, ".vercel", "project.json"),
    JSON.stringify({
      projectId: "prj_example",
      orgId: "team_example",
      projectName: "acme",
    }),
  );
  const state = workspace();
  const log = join(state, "vercel.log");
  const created = join(state, "created");
  const path = fakeBin({
    vercel: `echo "$@" >> "${log}"
case "$1 $2" in
  "--version "*) echo 69.0.0;;
  "whoami "*) echo tester;;
  "connect list")
    if [ -f "${created}" ]; then
      echo '{"connectors":[{"uid":"github/acme","projects":[]}],"pagination":{"next":null}}'
    else
      echo '{"connectors":[],"pagination":{"next":null}}'
    fi;;
  "connect create") touch "${created}"; exit 1;;
  "connect attach") exit 0;;
  *) exit 1;;
esac`,
  });
  const result = cli(["setup", target, "--yes", "--json"], {
    env: { PATH: `${path}:${process.env.PATH}` },
  });
  const outcomes = JSON.parse(result.stdout).outcomes;
  const status = (id) => outcomes.find((outcome) => outcome.id === id)?.status;
  assert.equal(status("connect:github"), "done", result.output);
  assert.equal(status("attach:github"), "done", result.output);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(
    calls.filter((call) => call.startsWith("connect create")).length,
    1,
  );
  assert.ok(
    calls.includes(
      "connect attach github/acme --project prj_example --yes --scope team_example",
    ),
    calls.join(" | "),
  );
});

test("a customer-managed connector names its developer console and the Connect redirect URL", () => {
  const target = generate(join(workspace(), "gmail"), [
    "--features",
    "none",
    "--integrations",
    "google",
  ]);
  const setup = readFileSync(join(target, "SETUP.md"), "utf8");
  assert.match(
    setup,
    /https:\/\/console\.cloud\.google\.com\/apis\/credentials/,
  );
  assert.match(setup, /https:\/\/connect\.vercel\.com\/callback/);
  const dryRun = cli(["setup", target, "--dry-run", "--yes"]);
  assert.match(
    dryRun.output.replace(/\s*│\s*/g, " "),
    /connect\.vercel\.com\/callback/,
  );
});

// The live run: without --yes, `vercel env add --environment preview` asks
// which Git branch, reads end-of-file from the piped value and exits 0 having
// added nothing, so setup reported secrets it never stored.
test("addEnv stores a Preview variable and checks it is listed", async () => {
  const state = workspace();
  const stored = join(state, "stored");
  writeFileSync(stored, "");
  const path = fakeBin({
    vercel: `case "$1 $2" in
  "env add")
    case " $* " in
      *" --yes "*) cat > /dev/null; echo "$3" >> "${stored}";;
      *) cat > /dev/null;;
    esac;;
  "env ls") echo "name  value  environments"; sed 's/$/  Encrypted  Preview/' "${stored}";;
  *) exit 1;;
esac`,
  });
  const previousPath = process.env.PATH;
  process.env.PATH = `${path}:${previousPath}`;
  try {
    const { addEnv } = await import("../src/setup/vercel.ts");
    const result = await addEnv(
      state,
      null,
      "BETTER_AUTH_SECRET",
      "value",
      "preview",
      true,
    );
    assert.equal(result.code, 0, result.stderr);
    assert.match(readFileSync(stored, "utf8"), /^BETTER_AUTH_SECRET$/m);

    // A CLI that exits 0 without adding is reported as a failure.
    writeFileSync(
      join(path, "vercel"),
      `#!/bin/sh\ncase "$1 $2" in "env add") cat > /dev/null;; "env ls") echo "name  value";; *) exit 1;; esac\n`,
    );
    const silent = await addEnv(state, null, "OTHER", "value", "preview", true);
    assert.equal(silent.code, 1);
    assert.match(silent.stderr, /OTHER is not listed for preview/);
  } finally {
    process.env.PATH = previousPath;
  }
});

test("setup shows the vercel env add command it runs", () => {
  const target = generate(join(workspace(), "acme"), [
    "--features",
    "billing,deploy",
    "--no-integrations",
  ]);
  const flat = cli(["setup", target, "--dry-run", "--yes"]).output.replace(
    /[\s│]+/g,
    " ",
  );
  assert.match(
    flat,
    /vercel env add BETTER_AUTH_SECRET --environment preview --sensitive --force --yes/,
  );
  assert.match(
    flat,
    /vercel env add STRIPE_WEBHOOK_SECRET --environment production --sensitive --force --yes/,
  );
  assert.doesNotMatch(flat, /env add BETTER_AUTH_SECRET preview/);
});
