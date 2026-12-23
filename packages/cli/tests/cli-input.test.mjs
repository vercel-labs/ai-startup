// What the CLI does with input it did not expect: free-text titles, bad flag
// values, typos, and runs with no terminal. Every case spawns the built bin
// with no TTY, the way a script or a coding agent runs it; only `vercel` and
// the package manager are faked, on PATH.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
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

test("help is scoped to each command and never opens a project or registry", () => {
  const cwd = workspace();
  const run = (...args) => {
    const result = cli(args, { cwd });
    assert.equal(result.status, 0, result.output);
    assert.equal(result.output, result.stdout);
    return result.stdout;
  };
  const overview = run("--help");
  assert.equal(run("-h"), overview);
  assert.equal(run("help"), overview);
  assert.match(overview, /Commands:[\s\S]*Global Options:[\s\S]*Examples:/);
  assert.doesNotMatch(overview, /--integrations|--package-manager|--fix/);
  for (const [name, option] of [
    ["create", "--package-manager"],
    ["add", "--pages"],
    ["setup", "--dry-run"],
    ["list", "--registry"],
    ["doctor", "--fix"],
  ]) {
    const help = run(name, "--help");
    assert.equal(run("help", name), help);
    assert.ok(help.includes(`ai-startup ${name} `));
    assert.ok(help.includes(option));
    assert.match(help, /Options:[\s\S]*Global Options:[\s\S]*Examples:/);
    if (name !== "create") assert.doesNotMatch(help, /--package-manager/);
  }
  assert.equal(run("list", "--registry", "-h"), run("help", "list"));
  for (const item of ["page", "pages", "features", "connections"]) {
    const help = run("add", item, "--help");
    assert.equal(run("help", "add", item), help);
    assert.ok(help.includes(`ai-startup add ${item}`));
  }
  assert.match(run("add", "connections", "-h"), /View more/);
  assert.deepEqual(readdirSync(cwd), []);
});

test("argument errors point to relevant help without polluting stdout", () => {
  const cwd = workspace();
  for (const [args, hint] of [
    [["add", "--pagess", "about"], "add --help"],
    [["add", "--pages", "--json"], "add --help"],
    [["demo", "--name", "-y"], "create --help"],
    [["help", "unknown"], "ai-startup --help"],
    [["help", "add", "unknown"], "add --help"],
  ]) {
    const result = cli(args, { cwd });
    assert.equal(result.status, 2, result.output);
    assert.equal(result.stdout, "");
    assert.match(result.output, /^Error:/);
    assert.ok(result.output.includes(hint), result.output);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test("create and add previews use the same dry run message and show actionable changes", () => {
  const cwd = workspace();
  const create = cli(["demo", "--dry-run"], { cwd });
  assert.equal(create.status, 0, create.output);
  assert.match(create.stdout, /Project plan/);
  const project = generate(join(cwd, "demo"));
  const add = cli(["add", "page", "about", "--dry-run"], { cwd: project });
  assert.equal(add.status, 0, add.output);
  assert.match(add.stdout, /Pages +\/about/);
  for (const preview of [create, add]) {
    assert.match(preview.stdout, /Dry run\. No files changed\./);
    assert.doesNotMatch(preview.stdout, /[┌└│]/);
  }
  assert.ok(!existsSync(join(project, "app/(marketing)/about")));
});

test("CLI output inherits the terminal palette even with styling enabled", () => {
  const cwd = workspace();
  const env = { NO_COLOR: undefined, FORCE_COLOR: "1", TERM: "xterm-256color" };
  for (const args of [
    ["--help"],
    ["list"],
    ["demo", ...quiet],
    ["setup", "demo", "--dry-run"],
  ]) {
    const { status, output } = cli(args, { cwd, env });
    assert.equal(status, 0, output);
    assert.ok(output.includes("\u001B[1m"), args.join(" "));
    // biome-ignore lint/suspicious/noControlCharactersInRegex: inspect ANSI styling codes.
    for (const [, code] of output.matchAll(/\u001B\[([0-9;]+)m/g)) {
      assert.ok(["1", "22", "4", "24"].includes(code), code);
    }
  }
});

test("--git respects an existing parent repository", () => {
  const cwd = workspace();
  mkdirSync(join(cwd, ".git"));
  const result = cli(["demo", "--yes", "--git", "--no-install", "--no-setup"], {
    cwd,
  });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Skipped git init/);
  assert.ok(!existsSync(join(cwd, "demo", ".git")));
});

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
    // A long absolute path can wrap after cd in the terminal frame.
    const output = result.output.replace(/cd\n│ +/g, "cd ");
    assert.ok(output.includes(`cd ${expected}`), result.output);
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

function terminalCli(cwd, binPath, items = [], env = {}) {
  // Drive the bundled CLI with one answer per prompt and no live registry.
  writeFileSync(
    join(cwd, "terminal.mjs"),
    `
    import { PassThrough } from "node:stream";
    const input = new PassThrough();
    const answers = JSON.parse(process.env.ANSWERS);
    input.isTTY = process.stdout.isTTY = true;
    if (process.env.TEST_VERCEL_TERMINAL) process.stderr.isTTY = true;
    input.setRawMode = enabled => {
      if (enabled) setImmediate(() => input.write(answers.shift() ?? "\\u0003"));
    };
    Object.defineProperty(process, "stdin", {value:input});
    globalThis.fetch = async () => Response.json({items:${JSON.stringify(items)}});
  `,
  );
  return (answers, ...args) =>
    cli(args, {
      cwd,
      env: {
        ...env,
        ANSWERS: JSON.stringify([...answers]),
        NODE_OPTIONS: "--import=./terminal.mjs",
        PATH: `${binPath}:${env.PATH ?? process.env.PATH}`,
      },
    });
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

test("npx prefers installed pnpm for creation and honors --package-manager", {
  skip: process.platform === "win32",
}, () => {
  const cwd = workspace();
  const calls = join(cwd, "calls");
  const env = {
    npm_config_user_agent: "npm/11.0.0 node/v24.0.0",
    PATH: fakeBin({
      pnpm: `echo "pnpm $*" >> "${calls}"
case "$1" in
  --version) echo 11.5.2 ;;
  install) exit 0 ;;
  *) exit 1 ;;
esac`,
      npm: `echo "npm $*" >> "${calls}"`,
    }),
  };
  const create = (name, ...flags) => {
    const result = cli([name, "--yes", "--no-git", "--no-setup", ...flags], {
      cwd,
      env,
    });
    assert.equal(result.status, 0, result.output);
    const read = (file) =>
      JSON.parse(readFileSync(join(cwd, name, file), "utf8"));
    return { state: read(".ai-startup.json"), manifest: read("package.json") };
  };
  const auto = create("auto");
  assert.equal(auto.state.packageManager, "pnpm");
  assert.equal(auto.manifest.packageManager, "pnpm@11.5.2");
  assert.ok(existsSync(join(cwd, "auto", "pnpm-workspace.yaml")));
  const explicit = create("explicit", "--package-manager", "npm");
  assert.equal(explicit.state.packageManager, "npm");
  assert.equal(explicit.manifest.packageManager, undefined);
  assert.equal(
    readFileSync(calls, "utf8"),
    "pnpm --version\npnpm install\nnpm install\n",
  );
});

test("npx falls back to npm when pnpm is missing or unusable", {
  skip: process.platform === "win32",
}, () => {
  for (const PATH of [workspace(), fakeBin({ pnpm: "exit 1" })]) {
    const result = cli(["demo", "--json", "--summary"], {
      cwd: workspace(),
      env: { PATH, npm_config_user_agent: "npm/11.0.0 node/v24.0.0" },
    });
    assert.equal(result.status, 0, result.output);
    assert.equal(JSON.parse(result.stdout).packageManager, "npm");
  }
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

test("Vercel link defaults to Yes only for deploying on push and lets arrows override it", {
  skip:
    !["darwin", "linux"].includes(process.platform) ||
    !existsSync("/usr/bin/script"),
  timeout: 10000,
}, async () => {
  const { runVercelInteractive } = await import("../src/setup/link.ts");
  const cwd = workspace();
  const bin = fakeBin({
    vercel: `test -t 0 && test -t 1 || exit 1
printf 'Name? '
read -r name
printf 'Connect this Git repository to automatically deploy changes on every push?\\n\\033[90m(y/'
sleep 0.05
printf 'N)\\033[39m '
read -r connect
printf 'Connect this Git repository to automatically deploy changes on every push? (y/N) '
read -r declined
printf 'Another question? (y/N) '
read -r other
printf 'Last question? (Y/n) '
read -r next
printf '%s/%s/%s/%s/%s' "$name" "$connect" "$declined" "$other" "$next" > answers`,
  });
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = output.isTTY = true;
  input.setRawMode = (raw) => {
    input.isRaw = raw;
  };
  input.isRaw = false;
  output.columns = 80;
  output.rows = 24;
  let drawn = "";
  const choices = [];
  const keys = ["demo\r", "\r", "\u001B[C", "\r", "\r", "\r"];
  output.on("data", (chunk) => {
    drawn += chunk;
    if (chunk.toString().includes("Enter confirm")) {
      choices.push(
        stripVTControlCharacters(chunk.toString()).match(/▌ (Yes|No)/)?.[1],
      );
    }
    if (
      chunk.toString().includes("Name?") ||
      chunk.toString().includes("Enter confirm")
    ) {
      const key = keys.shift();
      if (key) setImmediate(() => input.write(key));
    }
  });
  const previous = { PATH: process.env.PATH, TERM: process.env.TERM };
  process.env.PATH = `${bin}:${previous.PATH}`;
  process.env.TERM = "xterm";
  try {
    const result = await runVercelInteractive(
      cwd,
      ["link", "--project", "demo"],
      true,
      {
        input,
        output,
      },
    );
    assert.equal(result.code, 0, drawn);
    assert.equal(result.gitPromptShown, true);
    assert.deepEqual(choices, ["Yes", "Yes", "No", "No", "Yes"]);
    assert.equal(drawn.split("\u001B[6D(Y/n) ").length - 1, 2);
    // Only the first confirmation needs an explicit y. Empty lines take
    // the native default, including No when the user moves off Yes.
    assert.equal(readFileSync(join(cwd, "answers"), "utf8"), "demo/y///");
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount("keypress"), 0);
  } finally {
    process.env.PATH = previous.PATH;
    if (previous.TERM === undefined) delete process.env.TERM;
    else process.env.TERM = previous.TERM;
  }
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
    vercel: `echo "$@" >> "${log}"\ncase "$1" in --version|login) echo ok;; *) echo "Logged out." >&2; exit 1;; esac`,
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

// The integration fixtures expose the same read-only checks as a generated
// app. No driver, provider CLI or real package manager is involved.
function fakeDependencies(target, probe = "process.exit(3)") {
  for (const file of [
    "next/package.json",
    "pg/package.json",
    "drizzle-kit/bin.cjs",
    "tsx/package.json",
    "tsx/index.js",
  ]) {
    const path = join(target, "node_modules", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.endsWith("json") ? '{"main":"index.js"}' : "");
  }
  writeFileSync(join(target, "scripts/check-db.mjs"), probe);
}

const linkedCommands = `
  "install --help") echo --no-env-pull;;
  "teams ls") echo '{"teams":[{"slug":"demo-team"}]}';;
  "integration list") echo '{"resources":[]}';;
  "integration installations") echo '{"installations":[]}';;
  "api "*) sed -e 's/projectId/id/' -e 's/orgId/accountId/' .vercel/project.json;;
  "env ls") echo '{"envs":[{"key":"DATABASE_URL"}]}' ;;
  "env pull") cp .env.local "$3";;`;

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
  writeFileSync(
    join(target, ".env.local"),
    "DATABASE_URL=postgres://localhost/demo\n",
  );
  fakeDependencies(target, "process.exit(0)");
  const path = fakeBin({
    npm: "exit 0",
    pnpm: "exit 0",
    yarn: "exit 0",
    bun: "exit 0",
    vercel: `echo "$@" >> "${log}"
case "$1 $2" in
  "--version "*) echo 69.0.0;;
  "whoami "*) echo tester;;
  ${linkedCommands}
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
  "env ls") echo '{"envs":[{"key":"BETTER_AUTH_SECRET"}]}';;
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
    /vercel env add BETTER_AUTH_SECRET --environment preview --sensitive --yes/,
  );
  assert.match(
    flat,
    /vercel env add STRIPE_WEBHOOK_SECRET --environment production --sensitive --yes/,
  );
  assert.doesNotMatch(flat, /env add BETTER_AUTH_SECRET preview/);
});

test("a failed schema push blocks Vercel deployment", () => {
  const target = generate(join(workspace(), "acme"), [
    "--features",
    "deploy",
    "--no-integrations",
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
  writeFileSync(
    join(target, ".env.local"),
    "DATABASE_URL=postgres://localhost/dev\n",
  );
  fakeDependencies(target);
  const log = join(workspace(), "calls");
  const path = fakeBin({
    vercel: `echo "$@" >> "${log}"
case "$1 $2" in
 "whoami "*) echo tester;;
 ${linkedCommands}
 *) exit 1;;
esac`,
    ...Object.fromEntries(
      ["pnpm", "npm", "yarn", "bun"].map((name) => [
        name,
        `echo "$@" >> "${log}"; exit 1`,
      ]),
    ),
  });
  const result = cli(["setup", target, "--yes", "--json"], {
    env: { PATH: `${path}:${process.env.PATH}` },
  });
  const report = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.ok(
    report.outcomes.some(
      (step) =>
        step.id === "deploy" &&
        step.status === "blocked" &&
        step.detail === "Schema incomplete",
    ),
    result.output,
  );
  assert.match(readFileSync(log, "utf8"), /run db:push/);
  assert.doesNotMatch(readFileSync(log, "utf8"), /^deploy/m);
});

test("a token error stops before SQL and offers one resume command for the right app", () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--features",
    "deploy",
    "--no-integrations",
    "--package-manager",
    "pnpm",
  ]);
  mkdirSync(join(target, ".vercel"));
  writeFileSync(
    join(target, ".vercel/project.json"),
    JSON.stringify({ projectId: "prj_demo", orgId: "team_demo" }),
  );
  writeFileSync(
    join(target, ".env.local"),
    "DATABASE_URL=postgres://owner@db.neon.tech/app\nVERCEL_OIDC_TOKEN=offline-test-only\n",
  );
  fakeDependencies(target);
  const bin = fakeBin({
    vercel: `case "$1 $2" in
 "whoami "*) echo tester;;
 ${linkedCommands}
 *) exit 1;;
esac`,
    pnpm: "exit 78",
  });
  const result = cli(["setup", "./demo", "--yes", "--json"], {
    cwd,
    env: { PATH: `${bin}:${process.env.PATH}` },
  });
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.outcomes.filter((s) => s.status === "failed").map((s) => s.id),
    ["db-push"],
  );
  assert.equal(
    report.outcomes.find((s) => s.id === "deploy").status,
    "blocked",
  );
  assert.match(result.output, /before SQL ran/);
  assert.doesNotMatch(result.output, /partially applied|offline-test-only/);
  assert.equal(
    result.output.replace(/[\s│]+/g, " ").split("ai-startup.mjs setup ./demo")
      .length - 1,
    1,
  );
});

test("a generated project resumes passwordless Neon setup without reprovisioning", () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--no-integrations",
    "--features",
    "none",
    "--package-manager",
    "npm",
  ]);
  const existing = cli(["demo", ...quiet], { cwd });
  assert.equal(existing.status, 1);
  assert.match(
    existing.output.replace(/\s+/g, " "),
    /ai-startup\.mjs setup \.\/demo/,
  );
  const manifest = JSON.parse(
    readFileSync(join(target, "package.json"), "utf8"),
  );
  assert.ok(manifest.dependencies["@vercel/integrations"]);
  assert.match(
    manifest.scripts["db:push"],
    /--import .\/scripts\/drizzle-neon.mjs/,
  );
  assert.ok(existsSync(join(target, "scripts/drizzle-neon.mjs")));
  mkdirSync(join(target, ".vercel"));
  writeFileSync(
    join(target, ".vercel/project.json"),
    JSON.stringify({
      projectId: "prj_example",
      orgId: "team_example",
      projectName: "demo",
    }),
  );
  writeFileSync(
    join(target, ".env.local"),
    [
      "DATABASE_URL=postgres://owner@direct-pooler.neon.tech/db?sslmode=require",
      "DATABASE_URL_UNPOOLED=postgres://owner@direct.neon.tech/db?sslmode=require",
      "VERCEL_OIDC_TOKEN=offline-test-only",
    ].join("\n"),
  );
  // Keep the following AI Gateway check offline.
  writeFileSync(join(target, "agent/agent.ts"), "");
  const log = join(cwd, "steps.log");
  fakeDependencies(
    target,
    `import {existsSync} from "node:fs";process.exit(existsSync("applied")?0:3)`,
  );
  const bin = fakeBin({
    vercel: `echo "$@" >> "${log}"
case "$1 $2" in
  "whoami "*) echo tester;;
  ${linkedCommands}
  *) exit 1;;
esac`,
    npm: `echo "$@" >> "${log}"; touch applied`,
  });
  const result = cli(["setup", target, "--yes", "--json"], {
    env: { PATH: `${bin}:${process.env.PATH}` },
  });
  const { outcomes } = JSON.parse(result.stdout);
  assert.equal(
    outcomes.find((s) => s.id === "db-push")?.status,
    "done",
    result.output,
  );
  const calls = readFileSync(log, "utf8");
  assert.match(calls, /^run db:push$/m);
  assert.doesNotMatch(calls, /^(install neon|link|deploy)/m);
  assert.doesNotMatch(result.output + calls, /owner@|offline-test-only/);
});

test("the Neon preload retries a new connection and redacts permanent errors before Drizzle starts", () => {
  const cwd = workspace();
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "lib/db"), { recursive: true });
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
  writeFileSync(
    join(cwd, "scripts/drizzle-neon.mjs"),
    readFileSync(join(cliRoot, "templates/base/scripts/drizzle-neon.mjs")),
  );
  writeFileSync(join(cwd, "lib/env.ts"), "export function getEnv(){return {}}");
  writeFileSync(
    join(cwd, "lib/db/neon.ts"),
    `export function neonPassword() {
      let calls = 0;
      return async () => {
        console.log("attempt");
        if (calls++ === 0) throw Object.assign(new Error("sensitive-data"), {status: Number(process.env.RESPONSE)});
        return "offline-test-only";
      };
    }`,
  );
  const run = (status) =>
    spawnSync(
      process.execPath,
      [
        "--import",
        "./scripts/drizzle-neon.mjs",
        "-e",
        'if (process.env.PGPASSWORD !== "offline-test-only") process.exit(1); console.log("ready")',
      ],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, RESPONSE: String(status) },
        timeout: 5000,
      },
    );
  const fresh = run(404);
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.equal(fresh.stdout.trim(), "attempt\nattempt\nready");
  const denied = run(403);
  assert.equal(denied.status, 78, denied.stderr);
  assert.equal(denied.stdout.trim(), "attempt");
  assert.match(denied.stderr, /HTTP 403/);
  assert.doesNotMatch(
    fresh.stderr + denied.stderr,
    /sensitive-data|offline-test-only/,
  );
});

test("setup animates slow Vercel and Marketplace checks and clears before prompts or errors", {
  skip: process.platform === "win32",
}, () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--mode",
    "subscription",
    "--no-integrations",
  ]);
  fakeDependencies(target);
  const path = fakeBin({
    vercel: `case "$1 $2" in
  "whoami "*) echo tester;;
  "link --project")
    mkdir -p .vercel
    echo '{"projectId":"prj_demo","orgId":"team_demo"}' > .vercel/project.json;;
  "api "*) sleep 0.45; echo '{"id":"prj_demo","accountId":"team_demo"}';;
  "env ls")
    sleep 0.45
    if test -f neon-ready; then echo '{"envs":[{"key":"DATABASE_URL"}]}'
    else echo '{"envs":[]}'; fi;;
  "install neon") touch neon-ready;;
  "integration list") test "$4" = neon || exit 1; echo '{"resources":[]}';;
  ${linkedCommands}
  *) exit 1;;
esac`,
  });
  const result = terminalCli(cwd, path)("\r\r\r", "setup", "demo");
  assert.equal(result.status, 1, result.output);
  const labels = [
    "Verifying Vercel project and team",
    "Checking for an existing database",
    "Verifying the Neon connection in Development",
    "Checking for an existing Stripe connection",
  ];
  let offset = 0;
  for (const label of labels) {
    const first = result.output.indexOf(label, offset);
    const last = result.output.lastIndexOf(label);
    assert.ok(first >= offset && last > first, result.output);
    offset = last + label.length;
    assert.ok(result.output.startsWith("\u001B[2K\r", offset), result.output);
  }
  assert.match(
    result.output,
    /Linked to prj_demo[\s\S]*Checking for an existing database[\s\S]*Provision a Neon Postgres database[\s\S]*Neon connected[\s\S]*Checking for an existing Stripe connection[\s\S]*Could not verify existing Stripe resources/,
  );
  // The same slow checks stay silent in a pipe.
  const piped = cli(["setup", "demo", "--yes", "--json"], {
    cwd,
    env: { PATH: `${path}:${process.env.PATH}` },
  });
  assert.equal(JSON.parse(piped.stdout).ok, false);
  for (const label of labels)
    assert.ok(!piped.output.includes(label), piped.output);
});

function recoveryFixture({
  commands = "",
  probe = "process.exit(3)",
  push = "exit 0",
  deploy = true,
} = {}) {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--features",
    deploy ? "deploy" : "none",
    "--no-integrations",
    "--package-manager",
    "npm",
  ]);
  const calls = join(cwd, "calls");
  mkdirSync(join(target, ".vercel"));
  writeFileSync(
    join(target, ".vercel/project.json"),
    JSON.stringify({ projectId: "prj_demo", orgId: "team_demo" }),
  );
  writeFileSync(
    join(target, ".env.local"),
    "DATABASE_URL=postgres://localhost/demo\nBETTER_AUTH_SECRET=local-value\n",
  );
  writeFileSync(join(target, "agent/agent.ts"), "");
  fakeDependencies(target, probe);
  const directory = fakeBin({
    vercel: `echo "$@" >> "${calls}"
case "$1 $2" in
  ${commands}
  "whoami "*) echo tester;;
  ${linkedCommands}
  *) exit 1;;
esac`,
    npm: `echo "$@" >> "${calls}"\n${push}`,
  });
  const execute = (args = ["setup", "demo", "--yes", "--json"]) => {
    const result = cli(args, {
      cwd,
      env: { PATH: `${directory}:${process.env.PATH}` },
    });
    return { ...result, report: JSON.parse(result.stdout) };
  };
  return {
    target,
    cwd,
    directory,
    execute,
    calls: () => readFileSync(calls, "utf8"),
  };
}

test("unattended setup never registers a guessed Stripe webhook when domain lookup fails", {
  skip: process.platform === "win32",
}, () => {
  const f = recoveryFixture({
    commands: `"env ls") echo '{"envs":[{"key":"DATABASE_URL"},{"key":"STRIPE_SECRET_KEY"}]}';;
      "api /v9/projects/prj_demo/domains") exit 1;;`,
    probe: "process.exit(0)",
  });
  const metadata = join(f.target, ".ai-startup.json");
  const state = JSON.parse(readFileSync(metadata, "utf8"));
  state.features.push("billing");
  writeFileSync(metadata, JSON.stringify(state));
  writeFileSync(
    join(f.target, ".env.local"),
    "DATABASE_URL=postgres://localhost/demo\nSTRIPE_SECRET_KEY=sk_test_fixtureonly\nSTRIPE_WEBHOOK_SECRET=whsec_localfixture\nBETTER_AUTH_SECRET=local-value\n",
  );
  const stripe = join(f.directory, "stripe");
  writeFileSync(
    stripe,
    `#!/bin/sh
echo "stripe $@" >> "${join(f.cwd, "calls")}"
case "$1" in
  --version|version) echo stripe;;
  prices) echo '{"data":[{"id":"price_test"}]}';;
  *) exit 1;;
esac
`,
  );
  chmodSync(stripe, 0o755);
  const result = f.execute();
  assert.equal(result.status, 1, result.output);
  assert.match(
    result.output,
    /Could not verify the linked project's production domain/,
  );
  assert.match(f.calls(), /api .*prj_demo\/domains/);
  assert.doesNotMatch(f.calls(), /webhook_endpoints create|^deploy/m);
});

test("failure and unrecognized output on env ls never trigger an install or a write", () => {
  for (const command of [
    "exit 1",
    "echo '{\"unknown\":[]}'",
    "echo '{\"envs\":[{}]}'",
  ]) {
    const f = recoveryFixture({ commands: `"env ls") ${command};;` });
    const r = f.execute();
    assert.equal(r.status, 1);
    assert.match(r.output, /Cannot verify the development variables/);
    assert.doesNotMatch(
      f.calls(),
      /install neon|env pull|db:push|deploy|env add/,
    );
  }
});

test("setup waits for a listed Neon URL and its token before applying SQL once", () => {
  const f = recoveryFixture({
    commands: `"env pull")
      if [ ! -f first ]; then
        touch first
        echo VERCEL_OIDC_TOKEN=early-token > "$3"
      elif [ ! -f second ]; then
        touch second
        echo DATABASE_URL=postgres://owner@demo.neon.tech/app > "$3"
      else
        echo DATABASE_URL=postgres://owner@demo.neon.tech/app > "$3"
        echo VERCEL_OIDC_TOKEN=fresh-token >> "$3"
      fi;;`,
    probe:
      'import {existsSync} from "node:fs"; process.exit(existsSync("done")?0:3)',
    push: "touch done",
    deploy: false,
  });
  const file = join(f.target, ".env.local");
  writeFileSync(file, "BETTER_AUTH_SECRET=local-value\n");
  const result = f.execute();
  assert.equal(result.status, 0, result.output);
  assert.equal(f.calls().match(/env pull/g)?.length, 3);
  assert.equal(f.calls().match(/run db:push/g)?.length, 1);
  assert.doesNotMatch(f.calls(), /install neon/);
  const saved = readFileSync(file, "utf8");
  assert.match(saved, /VERCEL_OIDC_TOKEN=fresh-token/);
  assert.match(saved, /BETTER_AUTH_SECRET=local-value/);
  assert.doesNotMatch(result.output, /early-token|fresh-token|local-value/);
});

test("a retry discards the partial file from a transport failure", () => {
  const f = recoveryFixture({
    commands: `"env pull")
      if [ ! -f first ]; then
        touch first
        echo DATABASE_URL=postgres://localhost/partial > "$3"
        echo ECONNRESET >&2
        exit 1
      fi
      [ ! -e "$3" ] || exit 1
      echo DATABASE_URL=postgres://localhost/fresh > "$3";;`,
    probe: "process.exit(0)",
    deploy: false,
  });
  const result = f.execute();
  assert.equal(result.status, 0, result.output);
  assert.equal(f.calls().match(/env pull/g)?.length, 2);
  assert.match(
    readFileSync(join(f.target, ".env.local"), "utf8"),
    /localhost\/fresh/,
  );
});

test("a local edit or relink during a pull stops setup before SQL", () => {
  for (const [edit, reason] of [
    ["echo CUSTOM=changed >> .env.local", /\.env\.local changed/],
    [
      `echo '{"projectId":"prj_other","orgId":"team_demo"}' > .vercel/project.json`,
      /link changed/,
    ],
  ]) {
    const f = recoveryFixture({
      commands: `"env pull") echo DATABASE_URL=postgres://localhost/new > "$3"; ${edit};;`,
    });
    const file = join(f.target, ".env.local");
    const before = readFileSync(file, "utf8");
    const result = f.execute();
    assert.equal(result.status, 1);
    assert.match(
      result.report.outcomes.find((s) => s.id === "env-pull").detail,
      reason,
    );
    assert.equal(
      readFileSync(file, "utf8"),
      before + (edit.includes("CUSTOM") ? "CUSTOM=changed\n" : ""),
    );
    assert.doesNotMatch(f.calls(), /db:push|deploy/);
  }
});

test("a failed environment pull preserves the original file and blocks SQL", () => {
  for (const [command, reason, attempts] of [
    [
      'echo "DATABASE_URL=broken" > "$3"; echo "private-value" >&2; exit 1',
      /vercel env pull.*exit 1/i,
      1,
    ],
    ["echo ECONNRESET >&2; exit 130", /cancelled/, 1],
    ['echo "DATABASE_URL=private-value" > "$3"', /not a valid Postgres URL/, 1],
    ['echo "# empty" > "$3"', /empty/i, 4],
    [
      'echo "VERCEL_OIDC_TOKEN=private-value" > "$3"',
      /DATABASE_URL missing/,
      4,
    ],
  ]) {
    const f = recoveryFixture({ commands: `"env pull") ${command};;` });
    const file = join(f.target, ".env.local");
    const original = readFileSync(file, "utf8");
    const r = f.execute();
    assert.equal(r.status, 1);
    assert.match(
      r.report.outcomes.find((s) => s.id === "env-pull").detail,
      reason,
    );
    assert.equal(f.calls().match(/env pull/g)?.length, attempts);
    assert.equal(readFileSync(file, "utf8"), original);
    assert.deepEqual(
      r.report.outcomes
        .filter((step) => step.status === "blocked")
        .map((step) => step.id),
      ["db-push", "deploy"],
    );
    assert.doesNotMatch(f.calls(), /db:push|deploy/);
    assert.doesNotMatch(r.output, /local-value|private-value/);
    assert.deepEqual(
      readdirSync(f.target).filter((name) =>
        name.startsWith(".env.ai-startup-"),
      ),
      [],
    );
  }
});

test("a failed provisioning attempt is never retried blindly, even after restart", () => {
  const f = recoveryFixture({
    commands: `"env ls") echo '{"envs":[]}';;
    "install neon") exit 1;;`,
  });
  assert.equal(f.execute().status, 1);
  const again = f.execute();
  assert.equal(again.status, 1);
  assert.match(again.output, /previous Neon provisioning/);
  assert.equal(f.calls().match(/install neon/g).length, 1);
  const progress = readFileSync(
    join(f.target, ".vercel/ai-startup/progress.json"),
    "utf8",
  );
  assert.doesNotMatch(progress, /DATABASE_URL|local-value|postgres:/);
  assert.deepEqual(JSON.parse(progress).pending, ["neon"]);
});

test("partial schemas, lost connections and token failures are blocked before SQL", () => {
  for (const code of [4, 75, 78]) {
    const f = recoveryFixture({ probe: `process.exit(${code})` });
    const result = f.execute();
    assert.equal(result.status, 1);
    assert.doesNotMatch(f.calls(), /run db:push|deploy/);
    assert.equal(f.calls().match(/env pull/g).length, code === 78 ? 2 : 1);
  }
});

test("an unverified schema cannot deploy or repeat SQL unattended", () => {
  const f = recoveryFixture();
  assert.equal(f.execute().status, 1);
  assert.equal(f.execute().status, 1);
  assert.equal(f.calls().match(/run db:push/g).length, 1);
  assert.doesNotMatch(f.calls(), /deploy/);
});

test("a verified schema is checked again on resume without repeating a push", () => {
  const f = recoveryFixture({
    probe:
      'import {existsSync} from "node:fs"; process.exit(existsSync("done")?0:3)',
    push: "touch done",
    deploy: false,
  });
  const first = f.execute();
  assert.equal(first.status, 0, first.output);
  const next = f.execute();
  assert.equal(next.status, 0, next.output);
  assert.equal(
    next.report.outcomes.find((step) => step.id === "db-push").status,
    "already",
  );
  assert.equal(f.calls().match(/run db:push/g).length, 1);
});

test("doctor checks a generated app without changing its setup state or printing values", () => {
  const f = recoveryFixture({ probe: "process.exit(0)" });
  const result = f.execute(["doctor", "demo", "--json"]);
  assert.equal(result.status, 0, result.output);
  assert.equal(
    result.report.checks.find((check) => check.name === "Node.js")?.status,
    Number.parseInt(process.versions.node, 10) >= 24 ? "pass" : "warning",
  );
  assert.ok(
    result.report.checks.some(
      (check) => check.name === "Database" && check.status === "pass",
    ),
  );
  assert.doesNotMatch(result.output, /local-value|postgres:/);
  assert.doesNotMatch(f.calls(), /env pull|deploy|db:push|install neon/);
  assert.ok(!existsSync(join(f.target, ".vercel/ai-startup")));
  assert.equal(
    f.execute(["doctor", "demo", "--fix", "--json", "--yes"]).status,
    1,
  );
});

test("deployment stops if upload inventory cannot be verified", () => {
  const f = recoveryFixture({
    probe: "process.exit(0)",
    commands: `
    "env ls") echo '{"envs":[{"key":"DATABASE_URL"},{"key":"BETTER_AUTH_SECRET"}]}';;
    "deploy --dry") echo '{"files":[{}]}';;`,
  });
  const r = f.execute();
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /inventory/);
  assert.doesNotMatch(f.calls(), /^deploy --scope/m);
});

test("a mismatched linked project cannot provision or use existing settings", () => {
  const f = recoveryFixture({
    commands: `"api "*) echo '{"id":"prj_other","accountId":"team_demo"}';;`,
  });
  assert.equal(f.execute().status, 1);
  assert.doesNotMatch(f.calls(), /env ls|env pull|install neon|db:push|deploy/);
});

test("Vercel root mismatches stop before deployment secrets or uploads", () => {
  const f = recoveryFixture({
    probe: "process.exit(0)",
    commands: `
    "api "*) echo '{"id":"prj_demo","accountId":"team_demo","link":{},"rootDirectory":null}';;`,
  });
  mkdirSync(join(f.cwd, ".git"));
  const result = f.execute();
  assert.equal(result.status, 1);
  assert.match(result.output, /Root Directory.*demo/);
  assert.doesNotMatch(f.calls(), /env add|^deploy/m);
});

test("repeated setup verifies a successful deployment and never submits it twice", () => {
  const f = recoveryFixture({
    probe: "process.exit(0)",
    commands: `
    "api /v13/deployments/app.vercel.app") echo '{"projectId":"prj_demo","readyState":"READY","target":"production"}';;
    "env ls") echo '{"envs":[{"key":"DATABASE_URL"},{"key":"BETTER_AUTH_SECRET"}]}';;
    "deploy --dry") echo '{"files":[{"path":"package.json"}]}';;
    "deploy --scope") echo "https://app.vercel.app";;`,
  });
  for (const status of ["done", "already"]) {
    const r = f.execute([
      "setup",
      "demo",
      "--agent",
      ...(status === "done" ? ["--allow-deploy"] : []),
    ]);
    const deployment = r.report.outcomes.find((step) => step.id === "deploy");
    assert.equal(deployment?.target, "production", r.output);
    assert.equal(deployment?.detail, "https://app.vercel.app");
    assert.equal(r.status, 0, r.output);
    assert.equal(
      r.report.outcomes.find((step) => step.id === "deploy").status,
      status,
    );
  }
  assert.equal(f.calls().match(/^deploy --scope/gm).length, 1);
});

test("an install failure leaves a resumable app without provisioning anything", () => {
  const cwd = workspace();
  const bin = fakeBin({ npm: "exit 1", vercel: "touch provider-called" });
  const result = cli(["demo", "--package-manager", "npm", "--yes", "--setup"], {
    cwd,
    env: { PATH: `${bin}:${process.env.PATH}` },
  });
  assert.equal(result.status, 1);
  assert.match(result.output, /Resume with/);
  assert.ok(existsSync(join(cwd, "demo/.ai-startup.json")));
  assert.ok(!existsSync(join(cwd, "demo/provider-called")));
});

test("a connected resource without Development settings cannot be provisioned twice", () => {
  for (const reply of [
    'echo \'{"resources":[{"name":"demo"}]}\'',
    "exit 1",
    "echo unknown",
  ]) {
    const f = recoveryFixture({
      commands: `"env ls") echo '{"envs":[]}';;
      "integration list") ${reply};;`,
    });
    const r = f.execute();
    assert.equal(r.status, 1);
    assert.match(
      f.calls(),
      /integration list --integration neon --json --scope team_demo/,
    );
    assert.doesNotMatch(f.calls(), /install neon|db:push|deploy/);
  }
});

test("add combines pages, integrations and features without rebuilding a customized app", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--no-integrations",
    "--features",
    "none",
    "--title",
    "My App",
    "--connect-name",
    "custom",
  ]);
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const write = (file, data) => writeFileSync(join(cwd, file), data);
  const add = (...args) => cli(["add", ...args], { cwd });
  const before = read(".ai-startup.json");
  const secret = read(".env.local");
  write(
    "components/nav.tsx",
    `// Custom header\n${read("components/nav.tsx")}`,
  );
  const pkg = JSON.parse(read("package.json"));
  pkg.scripts.mine = "echo my-script";
  pkg.dependencies.react = "custom";
  write("package.json", JSON.stringify(pkg));
  const selection = ["blog", "github", "--pages", "about-us,dashboard/usage"];
  const preview = add(...selection, "--json");
  assert.equal(preview.status, 0, preview.output);
  const plan = JSON.parse(preview.stdout);
  assert.deepEqual(plan.added.features, ["blog", "integrations"]);
  assert.ok(plan.files.includes("app/dashboard/usage/page.tsx"));
  assert.equal(read(".ai-startup.json"), before);
  assert.ok(!existsSync(join(cwd, "app/dashboard/usage")));
  assert.ok(!preview.output.includes("BETTER_AUTH_SECRET="));
  const apply = (...args) => {
    const result = add(...args, "--yes", "--no-install");
    assert.equal(result.status, 0, result.output);
  };
  apply(...selection);
  assert.match(read("components/nav.tsx"), /^\/\/ Custom header/);
  assert.match(read("components/nav.tsx"), /href="\/about-us"/);
  assert.match(read("app/(marketing)/about-us/page.tsx"), /About Us/);
  assert.match(read("app/dashboard/usage/page.tsx"), /SiteHeader/);
  assert.match(read("lib/integrations.ts"), /github\/custom/);
  write(
    "lib/integrations.ts",
    read("lib/integrations.ts").replace("github/custom", "github/real-id"),
  );
  write("app/dashboard/usage/page.tsx", "// User content");
  apply("billing", "notion", "--pages", "dashboard/history");
  apply("page", "careers");
  assert.match(read("lib/integrations.ts"), /github\/real-id/);
  assert.match(read("lib/integrations.ts"), /notion\/custom/);
  assert.match(read("SETUP.md"), /Setup — My App/);
  assert.match(read(".env.example"), /STRIPE_SECRET_KEY=/);
  assert.equal(read(".env.local"), secret);
  assert.equal(read("app/dashboard/usage/page.tsx"), "// User content");
  assert.equal(JSON.parse(read("package.json")).scripts.mine, "echo my-script");
  assert.equal(JSON.parse(read("package.json")).dependencies.react, "custom");
  assert.equal(JSON.parse(read("package.json")).dependencies.stripe, "23.3.0");
  const sidebar = read("components/app-sidebar.tsx");
  for (const name of ["PlugIcon", "CreditCardIcon", "FileTextIcon"])
    assert.equal(sidebar.match(new RegExp(`import .*?${name}`, "g")).length, 1);
  assert.deepEqual(
    JSON.parse(add(...selection, "billing", "notion", "--json").stdout).files,
    [],
  );
  assert.match(cli(["setup", "--dry-run"], { cwd }).output, /stripe/i);
});

test("missing navigation leaves no stale imports in stock layouts", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--features",
    "none",
    "--no-integrations",
  ]);
  for (const file of ["components/nav.tsx", "components/app-sidebar.tsx"])
    rmSync(join(cwd, file));
  const run = (...args) => cli(["add", "blog", "billing", ...args], { cwd });
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const preview = run("--json");
  assert.equal(preview.status, 0, preview.output);
  assert.match(read("app/(marketing)/layout.tsx"), /<Nav/);
  const result = run("--yes", "--no-install");
  assert.equal(result.status, 0, result.output);
  assert.doesNotMatch(read("app/(marketing)/layout.tsx"), /\bNav\b/);
  const dashboard = read("app/dashboard/layout.tsx");
  assert.doesNotMatch(dashboard, /AppSidebar/);
  assert.match(dashboard, /readSubscription/);
  assert.match(dashboard, /if \(!session\)/);
  assert.ok(existsSync(join(cwd, "app/(marketing)/blog/page.tsx")));
});

test("add skips absent presentation hooks and reports manual links", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--features",
    "none",
    "--no-integrations",
  ]);
  const run = (...args) => cli(["add", ...args], { cwd });
  rmSync(join(cwd, "app/(marketing)"), { recursive: true });
  rmSync(join(cwd, "components/nav.tsx"));
  const sidebar = join(cwd, "components/app-sidebar.tsx");
  const custom = "export function AppSidebar() { return null; }";
  writeFileSync(sidebar, custom);
  const items = [
    "blog",
    "billing",
    "github",
    "--pages",
    "about,dashboard/reports",
  ];
  const preview = run(...items, "--json");
  assert.equal(preview.status, 0, preview.output);
  const { warnings, files } = JSON.parse(preview.stdout);
  assert.equal(warnings.length, 3);
  for (const route of [
    "/blog",
    "/pricing",
    "/about",
    "/dashboard/reports",
    "/dashboard/integrations",
    "/dashboard/billing",
  ])
    assert.ok(
      warnings.some((message) => message.includes(route)),
      route,
    );
  assert.ok(!files.includes("components/nav.tsx"));
  assert.ok(!existsSync(join(cwd, "app/(marketing)")));
  const result = run(...items, "--yes", "--no-install");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Add links manually/);
  assert.equal(readFileSync(sidebar, "utf8"), custom);
  assert.ok(!existsSync(join(cwd, "components/nav.tsx")));
  assert.ok(!existsSync(join(cwd, "app/(marketing)/page.tsx")));
  for (const path of [
    "(marketing)/blog",
    "(marketing)/blog/[slug]",
    "(marketing)/about",
    "(marketing)/pricing",
    "dashboard/reports",
    "dashboard/integrations",
  ])
    assert.ok(existsSync(join(cwd, "app", path, "page.tsx")), path);
  assert.deepEqual(JSON.parse(run(...items, "--json").stdout).files, []);
});

test("dashboard connections work without an agent but Eve items require one", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--features",
    "none",
    "--no-integrations",
  ]);
  rmSync(join(cwd, "agent"), { recursive: true });
  const run = (...args) => cli(["add", ...args], { cwd });
  for (const id of ["connection/linear", "extension/code"]) {
    const result = run("blog", id, "--yes");
    assert.notEqual(result.status, 0);
    assert.match(result.output, /require agent\/agent.ts/);
    assert.ok(!existsSync(join(cwd, "_posts")));
  }
  const preview = run("github", "--dry-run");
  assert.equal(preview.status, 0, preview.output);
  assert.match(preview.output, /Missing agent\/agent.ts/);
  const result = run("github", "--yes", "--no-install");
  assert.equal(result.status, 0, result.output);
  assert.ok(existsSync(join(cwd, "app/dashboard/integrations/page.tsx")));
  assert.ok(!existsSync(join(cwd, "agent/agent.ts")));
});

test("missing required dashboard and runtime hooks stop a mixed add before writes", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--features",
    "none",
    "--no-integrations",
  ]);
  for (const [file, args] of [
    ["app/dashboard/layout.tsx", ["--pages", "dashboard/reports"]],
    ["components/site-header.tsx", ["github"]],
    ["lib/auth/issuer.ts", ["notion"]],
    ["app/layout.tsx", ["analytics"]],
    ["agent/agent.ts", ["billing"]],
  ]) {
    const path = join(cwd, file);
    const original = readFileSync(path);
    rmSync(path);
    const result = cli(["add", "blog", ...args, "--yes", "--no-install"], {
      cwd,
    });
    assert.notEqual(result.status, 0, result.output);
    assert.ok(result.output.includes(file), result.output);
    assert.ok(!existsSync(join(cwd, "_posts")));
    writeFileSync(path, original);
  }
});

test("add refuses conflicts and unsafe paths before any writes", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--features",
    "none",
    "--no-integrations",
  ]);
  const before = readFileSync(join(cwd, ".ai-startup.json"), "utf8");
  const refuse = (...args) => {
    const result = cli(["add", "blog", ...args], { cwd });
    assert.notEqual(result.status, 0, result.output);
    assert.equal(readFileSync(join(cwd, ".ai-startup.json"), "utf8"), before);
    assert.ok(!existsSync(join(cwd, "_posts")));
  };
  refuse();
  for (const value of [
    "../outside",
    "dashboard/billing",
    "foo/bar",
    "sign-in",
    "product",
  ])
    refuse("--pages", value, "--yes");
  refuse("--integrations", "__proto__", "--yes");
  refuse("--eve", "connection/../../x", "--yes");
  refuse("github", "connection/github", "--yes");
  const header = join(cwd, "components/nav.tsx");
  const original = readFileSync(header, "utf8");
  writeFileSync(
    header,
    original.replace(
      "ai-startup:begin nav */}",
      "ai-startup:begin nav */}\n          custom",
    ),
  );
  refuse("--yes");
  writeFileSync(header, original);
  mkdirSync(join(cwd, "lib/blog"));
  writeFileSync(join(cwd, "lib/blog/posts.ts"), "mine");
  refuse("--yes");
  assert.equal(readFileSync(join(cwd, "lib/blog/posts.ts"), "utf8"), "mine");
  assert.equal(readFileSync(header, "utf8"), original);
});

test("Eve registry discovery, previews, installation, partial failure and retry", {
  skip: process.platform === "win32",
}, () => {
  const cwd = generate(join(workspace(), "demo"), ["--integrations", "notion"]);
  const fixture = join(cwd, "registry.mjs");
  writeFileSync(
    fixture,
    `
    globalThis.fetch = async (url) => {
      if(url!=="https://eve.dev/r/registry.json") throw Error("unexpected fetch");
      return Response.json({items:[
        {name:"connection/linear",title:"Linear",files:[{target:"agent/connections/linear.ts"}],meta:{eve:{setup:{}}}},
        {name:"extension/code",title:"Code",files:[{target:"agent/extensions/code.ts"}]},
        {name:"channel/slack",title:"Slack",meta:{eve:{setup:{}}}},
        {name:"channel/web",title:"Web"}
      ]});
    };
  `,
  );
  const env = { NODE_OPTIONS: "--import=./registry.mjs" };
  const local = join(cwd, "node_modules/.bin");
  mkdirSync(local, { recursive: true });
  const binary = join(local, "eve");
  writeFileSync(
    binary,
    `#!/bin/sh
echo "$@" >> calls
case "$2" in
connection/linear) touch agent/connections/linear.ts ;;
extension/code) test -e retry || exit 1; mkdir -p agent/extensions; touch agent/extensions/code.ts ;;
esac
`,
    { mode: 0o755 },
  );
  const run = (...args) => cli(args, { cwd, env });
  const catalog = JSON.parse(run("list", "--registry", "--json").stdout);
  assert.deepEqual(
    catalog.map((item) => item.id),
    ["channel/slack", "connection/linear", "extension/code"],
  );
  const selection = ["add", "--eve", "connection/linear,extension/code"];
  const preview = JSON.parse(run(...selection, "--json").stdout);
  assert.equal(preview.commands.length, 2);
  assert.ok(!existsSync(join(cwd, "calls")));
  const state = () =>
    JSON.parse(readFileSync(join(cwd, ".ai-startup.json"), "utf8"));
  const failed = run(...selection, "--yes");
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /--skip-install/);
  assert.deepEqual(state().eve, ["connection/linear"]);
  writeFileSync(join(cwd, "retry"), "");
  const retry = run(...selection, "--yes");
  assert.equal(retry.status, 0, retry.output);
  assert.deepEqual(state().eve, ["connection/linear", "extension/code"]);
  assert.deepEqual(state().connections, ["notion"]);
  assert.deepEqual(
    readFileSync(join(cwd, "calls"), "utf8").trim().split("\n"),
    [
      "add connection/linear --non-interactive --skip-setup",
      "add extension/code --non-interactive --skip-setup",
      "add extension/code --non-interactive --skip-setup",
    ],
  );
  assert.deepEqual(JSON.parse(run(...selection, "--json").stdout).commands, []);
  const slack = run("add", "channel/slack", "--yes");
  assert.equal(slack.status, 0, slack.output);
  assert.match(slack.output, /awaiting authorization/);
  assert.ok(!state().eve.includes("channel/slack"));
  assert.deepEqual(state().pendingEve, ["channel/slack"]);
  assert.match(
    slack.output,
    /eve add channel\/slack --skip-install --non-interactive/,
  );
  const calls = () => readFileSync(join(cwd, "calls"), "utf8");
  const first = calls();
  assert.match(first, /add channel\/slack --non-interactive --skip-setup\n$/);
  const pending = JSON.parse(run("add", "channel/slack", "--json").stdout);
  assert.deepEqual(pending.pendingEve, ["channel/slack"]);
  assert.deepEqual(pending.commands, []);
  // An unattended rerun must not reinstall, open a browser or need the index.
  writeFileSync(
    fixture,
    "globalThis.fetch = () => { throw Error('unexpected fetch') }",
  );
  assert.equal(run("add", "channel/slack", "--yes").status, 0);
  assert.deepEqual(state().pendingEve, ["channel/slack"]);
  mkdirSync(join(cwd, "agent/channels"), { recursive: true });
  const channel = join(cwd, "agent/channels/slack.ts");
  writeFileSync(channel, "// TODO");
  assert.equal(run("add", "channel/slack", "--yes").status, 0);
  assert.deepEqual(state().pendingEve, ["channel/slack"]);
  writeFileSync(
    channel,
    'import { slackChannel } from "eve/channels/slack";\nexport default slackChannel();',
  );
  assert.equal(run("add", "--dir", cwd, "channel/slack", "--yes").status, 0);
  assert.equal(state().pendingEve, undefined);
  assert.ok(state().eve.includes("channel/slack"));
  assert.equal(calls(), first);
  assert.equal(run("add", "channel/web", "--json").status, 1);
  const check = spawnSync(
    process.execPath,
    ["--test", "tests/integrations.test.mjs"],
    { cwd, encoding: "utf8" },
  );
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("an expired Slack request leaves create usable and resumes only setup", {
  skip: process.platform === "win32",
}, () => {
  const cwd = workspace();
  const app = join(cwd, "demo");
  const binPath = fakeBin({
    npm: `test "$1" = install || exit 1
mkdir -p node_modules/.bin
cp ../eve node_modules/.bin/eve`,
    vercel: "exit 1",
  });
  writeFileSync(
    join(cwd, "eve"),
    `#!/bin/sh
echo "$@" >> calls
test -d .git || exit 1
case "$*" in
  "add channel/slack --non-interactive --skip-setup") exit 0 ;;
  "add channel/slack --skip-install")
    grep -q pendingEve .ai-startup.json || exit 1
    if ! test -f retry; then
      mkdir -p .vercel
      echo '{"projectName":"demo-2"}' > .vercel/project.json
      echo "Setup request expired" >&2
      exit 1
    fi
    if ! test -f tried; then
      touch tried
      echo "Setup request expired" >&2
      exit 1
    fi
    mkdir -p agent/channels
    echo 'import { slackChannel } from "eve/channels/slack"; export default slackChannel();' > agent/channels/slack.ts ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
  const run = terminalCli(cwd, binPath, [
    { name: "channel/slack", title: "Slack", meta: { eve: { setup: {} } } },
  ]);
  const state = () =>
    JSON.parse(readFileSync(join(app, ".ai-startup.json"), "utf8"));
  // Create, set up Slack, leave pending, keep local, defer Vercel.
  const result = run(
    "yy\r\rn",
    "create",
    "demo",
    "--features",
    "none",
    "--integrations",
    "none",
    "--package-manager",
    "npm",
    "--eve",
    "channel/slack",
  );
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Setup request expired/);
  assert.match(result.output, /Leave pending/);
  assert.ok(
    result.output.includes(`add --dir ${realpathSync(app)} channel/slack`),
    result.output,
  );
  assert.match(result.output, /Set up later/);
  assert.match(result.output, /Slack setup is pending/);
  assert.deepEqual(state().pendingEve, ["channel/slack"]);
  assert.equal(state().eve, undefined);
  writeFileSync(join(app, "retry"), "");
  // Resume, then retry another expiration in the same session.
  const resumed = run("yyy", "add", "--dir", app, "channel/slack");
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(state().eve, ["channel/slack"]);
  assert.equal(state().pendingEve, undefined);
  assert.equal(
    JSON.parse(readFileSync(join(app, ".vercel/project.json"), "utf8"))
      .projectName,
    "demo-2",
  );
  assert.deepEqual(
    readFileSync(join(app, "calls"), "utf8").trim().split("\n"),
    [
      "add channel/slack --non-interactive --skip-setup",
      "add channel/slack --skip-install",
      "add channel/slack --skip-install",
      "add channel/slack --skip-install",
    ],
  );
});

test("add updates only the original pnpm defaults when a feature needs dependencies", () => {
  const cwd = generate(join(workspace(), "demo"), [
    "--package-manager",
    "pnpm",
    "--features",
    "none",
  ]);
  const file = join(cwd, "pnpm-workspace.yaml");
  const current = readFileSync(file, "utf8");
  assert.match(current, /ignoredOptionalDependencies:/);
  const original = current.split("\nignoredOptionalDependencies:")[0];
  writeFileSync(file, original);
  const apply = (...args) =>
    cli(["add", ...args, "--yes", "--no-install"], { cwd });
  assert.equal(apply("page", "about").status, 0);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(apply("blog").status, 0);
  assert.equal(readFileSync(file, "utf8"), current);
  const custom = `${original}# my preferences\n`;
  writeFileSync(file, custom);
  assert.equal(apply("analytics").status, 0);
  assert.equal(readFileSync(file, "utf8"), custom);
});

test("workspace preset stays invite-only and supports adding apps and private pages", () => {
  const root = workspace();
  const args = [
    join(root, "acme"),
    "--mode",
    "internal",
    "--integrations",
    "none",
  ];
  const plan = JSON.parse(cli([...args, "--json"]).stdout);
  assert.equal(plan.mode, "internal");
  assert.ok(!existsSync(args[0]));
  const result = cli([...args, ...quiet]);
  assert.equal(result.status, 0, result.output);
  const cwd = args[0];
  const read = (name) => readFileSync(join(cwd, name), "utf8");
  for (const path of [
    "app/(marketing)",
    "app/plans",
    "lib/billing",
    "app/dashboard/integrations",
    "app/dashboard/activity",
    "agent/skills/team.ts",
    "agent/tools/workspace_draft.ts",
    "agent/instructions/workspace.ts",
    "agent/extensions/skills.ts",
    "lib/workspace/data.ts",
    "_posts",
  ])
    assert.ok(!existsSync(join(cwd, path)), path);
  for (const path of [
    "app/dashboard/skills/page.tsx",
    "app/dashboard/settings/page.tsx",
    "agent/instructions.md",
    "agent/channels/skills.ts",
    "agent/skills/weekly-update/SKILL.md",
    "agent/skills/meeting-prep/SKILL.md",
    "agent/skills/project-handoff/SKILL.md",
  ])
    assert.ok(existsSync(join(cwd, path)), path);
  assert.match(read("lib/auth/index.ts"), /acceptInvite/);
  assert.match(read("agent/schedules/tasks.ts"), /activeMember/);
  assert.match(read("drizzle.config.ts"), /workspace_member/);
  assert.match(read("lib/db/schema/index.ts"), /export { workspaceMember }/);
  assert.doesNotMatch(
    read("lib/db/schema/workspace.ts") + read("drizzle.config.ts"),
    /workspace_entry|workspace_settings/,
  );
  assert.match(read("agent/channels/skills.ts"), /await describe\(\)/);
  assert.match(read("app/dashboard/skills/page.tsx"), /\/eve\/v1\/skills/);
  assert.doesNotMatch(
    read("components/agent-chat.tsx"),
    /draftAction|Share reply/,
  );
  assert.match(read("SETUP.md"), /agent\/skills\/weekly-update/);
  assert.doesNotMatch(read("package.json"), /stripe/i);
  assert.match(read("SETUP.md"), /workspace:owner/);
  const run = (...items) =>
    cli(["add", ...items, "--no-install", "--yes"], { cwd });
  for (const item of ["blog", "billing", "internal"])
    assert.equal(run(item).status, 1);
  assert.equal(run("page", "about").status, 1);
  assert.equal(run("github", "--pages", "dashboard/progress").status, 0);
  assert.match(read("components/app-sidebar.tsx"), /dashboard\/skills/);
  assert.doesNotMatch(
    read("components/app-sidebar.tsx"),
    /dashboard\/activity/,
  );
  assert.match(read("components/app-sidebar.tsx"), /dashboard\/progress/);
  assert.match(read("components/app-sidebar.tsx"), /dashboard\/integrations/);
  assert.equal(JSON.parse(read(".ai-startup.json")).mode, "internal");
  assert.equal(
    cli(["setup", "--dry-run"], { cwd }).output.includes("stripe"),
    false,
  );
});

test("explicit modes set billing and legacy scripts retain their defaults", () => {
  const cwd = workspace();
  const preview = (...options) => cli(["acme", ...options, "--json"], { cwd });
  assert.ok(!JSON.parse(preview().stdout).features.includes("billing"));
  const paid = JSON.parse(preview("--mode", "subscription").stdout);
  assert.ok(
    paid.features.includes("billing") && paid.features.includes("blog"),
  );
  assert.ok(!paid.features.includes("internal"));
  const internal = JSON.parse(
    preview("--mode", "internal", "--all-features").stdout,
  );
  assert.ok(!internal.features.some((id) => ["billing", "blog"].includes(id)));
  for (const args of [
    ["--mode", "unknown"],
    ["--mode", "internal", "--features", "billing"],
    ["--features", "internal"],
  ])
    assert.equal(preview(...args).status, 2);
});

test("agent checks the team's Neon plan before suggesting a browser, even with --yes", () => {
  const f = recoveryFixture({
    commands: `"env ls") echo '{"envs":[{"key":"IGNORED","value":"sensitive-redacted"}]}';;
    "integration installations") echo '{"installations":[{"slug":"stripe"},{"slug":"neon","billingPlan":{"name":"Free"},"id":"private-id"}]}';;`,
  });
  const r = f.execute(["setup", "demo", "--agent", "--yes", "--allow-deploy"]);
  assert.equal(r.status, 0, r.output);
  assert.equal(r.report.ok, false);
  assert.equal(r.report.status, "needs_agent");
  assert.equal(r.report.step, "neon");
  assert.equal(r.report.action.kind, "agent");
  assert.equal(r.report.action.url, undefined);
  assert.equal(r.report.action.project, "demo");
  assert.equal(
    r.report.action.check,
    "development:DATABASE_URL|APP_DATABASE_URL",
  );
  assert.match(r.report.action.instructions, /installed on the team/);
  assert.match(
    r.report.action.instructions,
    /integration add neon --scope team_demo.*Free/,
  );
  assert.equal(r.report.action.teamId, "team_demo");
  assert.match(f.calls(), /integration installations --json --scope team_demo/);
  assert.doesNotMatch(
    r.output,
    /sensitive-redacted|private-id|vercel\.com\/marketplace/,
  );
  assert.doesNotMatch(
    f.calls(),
    /install neon|integration add|env pull|db:push|env add|deploy/,
  );
  assert.deepEqual(
    JSON.parse(
      readFileSync(join(f.target, ".vercel/ai-startup/progress.json"), "utf8"),
    ).pending,
    [],
  );
});

test("agent diagnoses existing, paid and uncertain resources without suggesting an install", () => {
  for (const [command, expected] of [
    [
      `"integration list") echo '{"resources":[{"name":"demo"}]}'`,
      /already connected.*Development/,
    ],
    [`"integration list") exit 1`, /Could not verify/],
    [
      `"integration installations") echo '{"installations":[{"slug":"neon","billingPlan":{"name":"Launch"}}]}'`,
      /Do not change the team's plan/,
    ],
    [
      `"integration installations") echo '{"installations":[{"slug":"neon"},{"slug":"neon"}]}'`,
      /which Neon installation/,
    ],
    [
      `"integration installations") echo '{"installations":[],"pagination":{"next":1}}'`,
      /Verify the team's Neon installation/,
    ],
    [
      `"integration installations") exit 1`,
      /Verify the team's Neon installation/,
    ],
  ]) {
    const f = recoveryFixture({
      commands: `"env ls") echo '{"envs":[]}';;
      ${command};;`,
    });
    const r = f.execute(["setup", "demo", "--agent"]);
    assert.equal(r.report.status, "needs_agent", r.output);
    assert.match(r.report.action.instructions, expected);
    assert.doesNotMatch(
      r.output + f.calls(),
      /integration add|install neon|vercel\.com\/marketplace/,
    );
  }
});

test("agent opens a public page and resumes when Development appears, then waits for deployment approval", {
  skip: process.platform === "win32",
}, () => {
  const f = recoveryFixture({
    probe: "process.exit(0)",
    commands: `
    "env ls") if test -f opened; then echo '{"envs":[{"key":"APP_DATABASE_URL"}]}'; else echo '{"envs":[]}'; fi;;`,
  });
  const opener = fakeBin({
    [process.platform === "darwin" ? "open" : "xdg-open"]: 'echo "$1" > opened',
  });
  const before = process.env.PATH;
  const display = process.env.DISPLAY;
  process.env.PATH = `${opener}:${before}`;
  process.env.DISPLAY = ":0";
  try {
    const r = f.execute(["setup", "demo", "--agent", "--open", "--wait"]);
    assert.equal(r.report.status, "waiting_for_user", r.output);
    assert.equal(r.report.step, "deploy");
    assert.equal(r.report.action.kind, "approval");
    assert.match(r.report.action.instructions, /Production/);
    assert.equal(
      readFileSync(join(f.target, "opened"), "utf8").trim(),
      "https://vercel.com/marketplace/neon",
    );
    assert.match(f.calls(), /env pull/);
    assert.doesNotMatch(f.calls(), /install neon|env add|^deploy/m);
  } finally {
    process.env.PATH = before;
    if (display === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = display;
  }
});

test("first-time agent setup resumes from signup through team onboarding without a second login", () => {
  const f = recoveryFixture({
    commands: `
    "whoami "*) if test -f signed-in; then echo tester; else echo "Logged out." >&2; exit 1; fi;;
    "teams ls") if test -f ready; then echo '{"teams":[{"slug":"new-team"}]}'; else echo '{"teams":[]}'; fi;;`,
  });
  rmSync(join(f.target, ".vercel/project.json"));
  const resume = () =>
    f.execute(["setup", "demo", "--agent", "--allow-deploy"]);
  const first = resume();
  assert.equal(first.report.status, "waiting_for_user", first.output);
  assert.equal(first.report.action.check, "vercel-whoami");
  assert.equal(first.report.action.signupUrl, "https://vercel.com/signup");
  assert.match(
    first.report.action.instructions,
    /vercel login.*vercel signup --email/,
  );
  assert.equal(f.calls().trim(), "whoami");

  writeFileSync(join(f.target, "signed-in"), "");
  const onboarding = resume();
  assert.equal(onboarding.report.status, "waiting_for_user", onboarding.output);
  assert.equal(onboarding.report.action.check, "vercel-teams");
  assert.equal(onboarding.report.action.url, "https://vercel.com/dashboard");
  assert.equal(onboarding.report.action.signupUrl, undefined);

  writeFileSync(join(f.target, "ready"), "");
  const ready = resume();
  assert.equal(ready.report.status, "needs_agent", ready.output);
  assert.match(ready.report.action.instructions, /vercel link .*--scope/);
  assert.doesNotMatch(
    f.calls(),
    /^(signup|login|teams create|link|install neon|deploy)/m,
  );
});

test("inconclusive Vercel checks never suggest creating an account or team", () => {
  for (const command of [
    `"whoami "*) echo "offline private-error" >&2; exit 1;;`,
    `"teams ls") echo "private-error" >&2; exit 1;;`,
    `"teams ls") echo '{"teams":[],"pagination":{"next":123}}';;`,
    `"teams ls") echo '{"teams":[{}]}';;`,
  ]) {
    const f = recoveryFixture({ commands: command });
    rmSync(join(f.target, ".vercel/project.json"));
    const r = f.execute(["setup", "demo", "--agent"]);
    assert.equal(r.report.status, "needs_agent", r.output);
    assert.equal(r.report.action.url, undefined);
    assert.equal(r.report.action.signupUrl, undefined);
    assert.doesNotMatch(
      r.output,
      /private-error|vercel link --yes|vercel signup/,
    );
  }
});

test("interactive setup offers signup, verifies the account, and supports deferral", {
  skip: process.platform === "win32",
}, () => {
  const f = recoveryFixture({
    commands: `
    "whoami "*) if test -f signed-in; then echo tester; else echo "Logged out." >&2; exit 1; fi;;
    "signup --help") echo --email;;
    "signup ") touch signed-in;;
    "teams ls") echo '{"teams":[]}';;`,
  });
  rmSync(join(f.target, ".vercel/project.json"));
  const run = terminalCli(f.cwd, f.directory);
  const deferred = run(["\r", "jj\r"], "setup", "demo");
  assert.equal(deferred.status, 0, deferred.output);
  assert.equal(f.calls().trim(), "whoami");
  const signup = run(["\r", "j\r"], "setup", "demo");
  assert.equal(signup.status, 0, signup.output);
  assert.match(signup.output, /Create account/);
  assert.match(signup.output, /no Vercel teams|no teams/);
  assert.match(
    f.calls(),
    /signup --help\nsignup\nwhoami\ninstall --help\nteams ls --json/,
  );
  assert.doesNotMatch(
    f.calls(),
    /^(login|teams create|link|install neon|deploy)/m,
  );
});

test("older Vercel CLIs use browser signup followed by a verified login", {
  skip: process.platform === "win32",
}, () => {
  const f = recoveryFixture({
    commands: `
    "whoami "*) if test -f signed-in; then echo tester; else echo "No existing credentials" >&2; exit 1; fi;;
    "signup --help") exit 1;;
    "login ") touch signed-in;;
    "teams ls") echo '{"teams":[]}';;`,
  });
  rmSync(join(f.target, ".vercel/project.json"));
  const opener = fakeBin({
    [process.platform === "darwin" ? "open" : "xdg-open"]: 'echo "$1" > opened',
  });
  const run = terminalCli(f.cwd, f.directory, [], {
    DISPLAY: ":0",
    PATH: `${opener}:${process.env.PATH}`,
  });
  const signup = run(["\r", "j\r", "\r"], "setup", "demo");
  assert.equal(signup.status, 0, signup.output);
  assert.equal(
    readFileSync(join(f.target, "opened"), "utf8").trim(),
    "https://vercel.com/signup",
  );
  assert.match(f.calls(), /signup --help\nlogin\nwhoami/);
  assert.doesNotMatch(f.calls(), /^signup$|^link/m);
});

test("agent mode requires an explicit project link and never guesses the team", () => {
  const f = recoveryFixture();
  rmSync(join(f.target, ".vercel/project.json"));
  const r = f.execute(["setup", "demo", "--agent"]);
  assert.equal(r.report.status, "needs_agent", r.output);
  assert.equal(r.report.step, "vercel-link");
  assert.doesNotMatch(f.calls(), /^link|install neon|env pull|deploy/m);
});

test("agent refuses a client file inside the generated project", () => {
  const f = recoveryFixture();
  const r = cli(
    ["setup", "demo", "--agent", "--oauth-file", "demo/package.json"],
    { cwd: f.cwd },
  );
  assert.equal(r.status, 2);
  assert.match(r.output, /outside the project/);
});

test("owner opens only a private file in the browser and removes it after launch", {
  skip: process.platform === "win32",
}, () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--mode",
    "internal",
    "--no-integrations",
  ]);
  fakeDependencies(target);
  const token = "a".repeat(64);
  writeFileSync(
    join(target, ".env.local"),
    "DATABASE_URL=postgres://localhost/dev\n",
  );
  writeFileSync(
    join(target, "scripts/workspace-owner.ts"),
    `console.log("/sign-up#${token}");console.error("never-relay");`,
  );
  const opener = fakeBin({
    [process.platform === "darwin" ? "open" : "xdg-open"]: `
    grep -q 'http://localhost:3123/sign-up#${token}' "$1" || exit 1
    echo "$@" > opened
    echo never-relay >&2`,
  });
  const env = { DISPLAY: ":0", PATH: `${opener}:${process.env.PATH}` };
  const args = [
    "owner",
    "demo",
    "--json",
    "--email",
    "owner@example.com",
    "--origin",
  ];
  const bad = cli([...args, "https://unrelated.example.com"], { cwd, env });
  assert.equal(bad.status, 1);
  assert.ok(!existsSync(join(target, "opened")));
  const r = cli([...args, "http://localhost:3123"], { cwd, env });
  assert.equal(r.status, 0, r.output);
  assert.equal(JSON.parse(r.stdout).status, "browser_opened");
  const path = readFileSync(join(target, "opened"), "utf8").trim();
  assert.match(path, /invite\.html$/);
  assert.ok(!existsSync(path));
  assert.doesNotMatch(r.output + path, /never-relay|sign-up#|a{64}/);
});

test("agent refuses ambiguous approval flags and incompatible Vercel CLI before writes", () => {
  const f = recoveryFixture({ commands: `"install --help") echo "old CLI";;` });
  for (const flag of ["--allow-deploy=no", "--allow-live-stripe=0"]) {
    const r = cli(["setup", "demo", "--agent", flag], { cwd: f.cwd });
    assert.equal(r.status, 2, r.output);
  }
  const r = f.execute(["setup", "demo", "--agent"]);
  assert.equal(r.report.status, "failed");
  assert.match(r.output, /Update Vercel CLI/);
  assert.doesNotMatch(
    f.calls(),
    /install neon|env pull|db:push|env add|^deploy/m,
  );
});

test("agent suggests a Stripe sandbox first and still requires separate live approval", () => {
  const f = recoveryFixture({
    probe: "process.exit(0)",
    commands: `"env ls") if test -f connected; then echo '{"envs":[{"key":"DATABASE_URL"},{"key":"STRIPE_SECRET_KEY"}]}'; else echo '{"envs":[{"key":"DATABASE_URL"}]}'; fi;;`,
  });
  const metadata = join(f.target, ".ai-startup.json");
  const state = JSON.parse(readFileSync(metadata, "utf8"));
  state.features.push("billing");
  writeFileSync(metadata, JSON.stringify(state));
  const args = ["setup", "demo", "--agent", "--allow-deploy"];
  const first = f.execute(args);
  assert.equal(first.report.step, "stripe-install", first.output);
  assert.equal(first.report.status, "needs_agent");
  assert.equal(first.report.action.url, undefined);
  assert.match(
    first.report.action.instructions,
    /integration add stripe --scope team_demo.*--billing-plan sandbox --no-claim/,
  );
  assert.equal(first.report.action.check, "development:STRIPE_SECRET_KEY");
  assert.doesNotMatch(
    f.calls(),
    /integration add|install stripe|env pull|db:push|env add|^deploy/m,
  );
  writeFileSync(join(f.target, "connected"), "");
  writeFileSync(
    join(f.target, ".env.local"),
    "DATABASE_URL=postgres://localhost/demo\nSTRIPE_SECRET_KEY=sk_live_fixtureonly\n",
  );
  const second = f.execute(args);
  assert.equal(second.report.status, "waiting_for_user", second.output);
  assert.equal(second.report.action.kind, "approval");
  assert.match(second.report.action.instructions, /Live Stripe/);
  assert.doesNotMatch(second.output, /sk_live_fixture/);
  assert.doesNotMatch(f.calls(), /install stripe|env add|^deploy/m);
});

test("compact subscription plans match the walkthrough, with and without deployment", () => {
  for (const features of ["billing", "billing,deploy"]) {
    const cwd = workspace();
    const args = ["--features", features, "--no-integrations"];
    const selection = JSON.parse(
      cli(["create", "demo", ...args, "--json", "--summary", "--yes"], { cwd })
        .stdout,
    );
    assert.deepEqual(selection.requiresUserAction, []);
    assert.deepEqual(selection.mayRequireUserAction, [
      "neon",
      "stripe-install",
    ]);
    generate(join(cwd, "demo"), args);
    const setup = JSON.parse(
      cli(["setup", "demo", "--dry-run", "--json", "--yes"], { cwd }).stdout,
    );
    assert.deepEqual(
      setup.outcomes.map(({ id, title }) => ({ id, title })),
      selection.setup,
    );
    assert.equal(
      selection.setup.some((step) => step.id === "stripe-webhook:hosted"),
      features.includes("deploy"),
    );
    assert.equal(
      selection.setup.some((step) => step.id === "env-upload"),
      features.includes("deploy"),
    );
  }
});

// Fake GitHub, but exercise real Git commits, pushes and upstream tracking.
// Git can only use local files, even if URL rewriting breaks.
function githubFixture({
  empty = true,
  permission = "WRITE",
  signedIn = true,
  failPush = false,
  destination = "team/demo",
} = {}) {
  const cwd = realpathSync(workspace());
  const remote = join(cwd, "remote.git");
  const calls = join(cwd, "gh-calls");
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(cwd, "test.gitconfig"),
    GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.org",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.org",
  };
  const git = (...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  if (!failPush) git("init", "--quiet", "--bare", remote);
  git(
    "config",
    "--file",
    env.GIT_CONFIG_GLOBAL,
    `url.file://${remote}.insteadOf`,
    `https://github.com/${destination}.git`,
  );
  const binPath = fakeBin({
    npm: `touch package-lock.json unrelated.txt .env.other
mkdir -p .vercel
touch .vercel/private.json`,
    gh: `echo "$@" >> "${calls}"
case "$1 $2" in
  "api user") ${signedIn ? "echo person" : "exit 1"} ;;
  "api user/orgs") echo team ;;
  "repo create") exit 0 ;;
  "repo view") echo '{"nameWithOwner":"team/demo","isEmpty":${empty},"visibility":"PUBLIC","isArchived":false,"viewerPermission":"${permission}"}' ;;
  "config get") echo https ;;
  *) exit 1 ;;
esac`,
    vercel: "exit 1",
  });
  const run = terminalCli(cwd, binPath, [], env);
  const args = [
    "create",
    "demo",
    "--features",
    "none",
    "--no-integrations",
    "--package-manager",
    "npm",
    "--no-setup",
  ];
  return {
    git,
    remote,
    cwd,
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""),
    create: (keys, ...extra) => run(keys, ...args, ...extra),
  };
}

const githubTest = { skip: process.platform === "win32" };
const teamRepo = ["y", "j\r", "j\r", "\r", "\r"];
const existingRepo = ["y", "k\r", "https://github.com/team/demo.git\r"];

test(
  "create publishes a private organization repo only after confirmation",
  githubTest,
  () => {
    const f = githubFixture();
    const result = f.create([...teamRepo, "y"]);
    assert.equal(result.status, 0, result.output);
    assert.match(
      result.output,
      /Installing dependencies[\s\S]*Where should we store your code/,
    );
    assert.match(result.output, /Pushed main to GitHub/);
    assert.match(result.output, /Deploy on push · Vercel setup deferred/);
    assert.match(f.calls(), /repo create team\/demo --private/);
    const files = f
      .git("--git-dir", f.remote, "ls-tree", "-r", "--name-only", "main")
      .split("\n");
    for (const name of [
      "package.json",
      ".env.example",
      ".gitignore",
      ".ai-startup.json",
      "package-lock.json",
      "app/layout.tsx",
    ])
      assert.ok(files.includes(name), name);
    for (const name of [
      ".env.local",
      ".env.other",
      "unrelated.txt",
      ".vercel/private.json",
    ])
      assert.ok(!files.includes(name), name);
    assert.equal(
      f.git("-C", "demo", "rev-parse", "--abbrev-ref", "@{upstream}"),
      "origin/main",
    );
  },
);

test(
  "create accepts an existing empty repository and discloses its visibility",
  githubTest,
  () => {
    const f = githubFixture();
    const result = f.create([...existingRepo, "y"]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /team\/demo · public/);
    assert.match(result.output, /Pushed main to GitHub/);
    assert.doesNotMatch(f.calls(), /repo create/);
  },
);

test(
  "create refuses repositories with commits or without write access",
  githubTest,
  () => {
    for (const options of [{ empty: false }, { permission: "READ" }]) {
      const f = githubFixture(options);
      const result = f.create(existingRepo);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /Keeping your code local/);
      assert.equal(f.git("-C", "demo", "remote"), "");
      assert.equal(f.git("-C", "demo", "ls-files"), "");
    }
  },
);

test(
  "local, unattended, nested and --no-git creates never call GitHub",
  githubTest,
  () => {
    for (const mode of ["local", "--yes", "--no-git", "nested", "--dry-run"]) {
      const f = githubFixture();
      if (mode === "nested") f.git("init", "-q");
      const result = f.create(
        ["y", "\r"],
        ...(mode.startsWith("--") ? [mode] : []),
      );
      assert.equal(result.status, 0, result.output);
      assert.equal(f.calls(), "");
      if (mode === "local") assert.match(result.output, /Keep local for now/);
      else assert.doesNotMatch(result.output, /Where should we store/);
    }
  },
);

test(
  "declining or cancelling the first push leaves Git untouched",
  githubTest,
  () => {
    for (const key of ["\r", "\u0003"]) {
      const f = githubFixture();
      const result = f.create([...teamRepo, key]);
      assert.equal(result.status, key === "\r" ? 0 : 130, result.output);
      assert.doesNotMatch(f.calls(), /repo create/);
      assert.equal(f.git("-C", "demo", "remote"), "");
      assert.equal(f.git("-C", "demo", "ls-files"), "");
    }
  },
);

test(
  "GitHub login can be skipped and a failed push preserves the commit",
  githubTest,
  () => {
    const loggedOut = githubFixture({ signedIn: false });
    const local = loggedOut.create(["y", "j\r", "n"]);
    assert.equal(local.status, 0, local.output);
    assert.doesNotMatch(loggedOut.calls(), /auth login|repo create/);
    const failed = githubFixture({ failPush: true });
    const result = failed.create([...teamRepo, "y"]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /commit is saved locally/);
    assert.doesNotMatch(result.output, /Pushed main to GitHub/);
    assert.equal(
      failed.git("-C", "demo", "log", "-1", "--format=%s"),
      "Initial commit",
    );
  },
);

test("repository input accepts GitHub URLs and rejects malformed destinations", async () => {
  const { repositoryName } = await import("../src/setup/github.ts");
  for (const name of [
    "team/demo",
    "https://github.com/team/demo/",
    "git@github.com:team/demo.git",
  ])
    assert.equal(repositoryName(name), "team/demo");
  for (const name of [
    "--flag/demo",
    "https://other.example/team/demo",
    "team/..",
    "team/demo/tree/main",
    "https://github.com/team/demo?ref=main",
  ])
    assert.equal(repositoryName(name), undefined);
});

test(
  "deploy on push checks the project, account and repository, and respects a previous choice",
  githubTest,
  async () => {
    const { connectGitHubDeployments } = await import("../src/setup/github.ts");
    const { setPromptStreams } = await import("../src/tui/prompt.ts");
    const cwd = workspace();
    const binPath = fakeBin({
      vercel: `echo "$@" >> calls
case "$1 $2" in
  "api /v9/projects/prj_demo") cat project ;;
  "git connect") cp connected project ;;
  *) exit 1 ;;
esac`,
    });
    const link = { projectId: "prj_demo", orgId: "team_demo" };
    const project = { id: link.projectId, accountId: link.orgId };
    const github = { type: "github", org: "Team", repo: "Demo" };
    const check = (data, canOffer = true) => {
      writeFileSync(join(cwd, "project"), JSON.stringify(data));
      return connectGitHubDeployments(cwd, link, "team/demo", canOffer);
    };
    const originalPath = process.env.PATH;
    process.env.PATH = `${binPath}:${originalPath}`;
    const input = new PassThrough();
    const output = new PassThrough();
    input.isTTY = output.isTTY = true;
    const answers = ["n", "y"];
    input.setRawMode = (enabled) => {
      if (enabled) setImmediate(() => input.write(answers.shift() ?? "\u0003"));
    };
    const restore = setPromptStreams({ input, output });
    try {
      const connected = { ...project, link: github };
      writeFileSync(join(cwd, "connected"), JSON.stringify(connected));
      assert.equal(await check(connected), "Connected");
      assert.equal(
        await check({ ...connected, accountId: "other" }),
        "Unverified",
      );
      assert.equal(await check({ ...connected, id: "other" }), "Unverified");
      assert.equal(
        await check({ ...project, link: { ...github, repo: "other" } }),
        "Different repository connected",
      );
      assert.equal(await check(project, false), "Not connected");
      assert.deepEqual(answers, ["n", "y"]);
      assert.equal(await check(project), "Not connected");
      assert.equal(await check(project), "Connected");
      const calls = readFileSync(join(cwd, "calls"), "utf8").split("\n");
      assert.deepEqual(
        calls.filter((call) => call.startsWith("git connect")),
        [
          "git connect https://github.com/team/demo.git --project prj_demo --scope team_demo --yes",
        ],
      );
    } finally {
      setPromptStreams(restore);
      process.env.PATH = originalPath;
    }
  },
);

test(
  "a personal repository can use a custom name and explicit public visibility",
  githubTest,
  () => {
    const f = githubFixture({ destination: "person/custom-app" });
    const result = f.create(["y", "j\r", "\r", "custom-app\r", "j\r", "y"]);
    assert.equal(result.status, 0, result.output);
    assert.match(f.calls(), /repo create person\/custom-app --public/);
    assert.match(
      result.output,
      /GitHub · https:\/\/github.com\/person\/custom-app/,
    );
  },
);

test("a hook staging an unrelated file prevents publishing", githubTest, () => {
  const f = githubFixture();
  const hooks = join(f.cwd, "hooks");
  mkdirSync(hooks);
  writeFileSync(
    join(hooks, "pre-commit"),
    "#!/bin/sh\ngit add unrelated.txt\n",
    { mode: 0o755 },
  );
  f.git(
    "config",
    "--file",
    join(f.cwd, "test.gitconfig"),
    "core.hooksPath",
    hooks,
  );
  const result = f.create([...teamRepo, "y"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Nothing was pushed/);
  assert.doesNotMatch(f.calls(), /repo create/);
  assert.equal(f.git("-C", "demo", "remote"), "");
});

test(
  "missing gh explains how to install it and continues locally",
  githubTest,
  () => {
    const cwd = workspace();
    const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const path = fakeBin({ git: `exec "${git}" "$@"` });
    // Keep the host's GitHub CLI entirely off the child process's search path.
    const run = terminalCli(cwd, path, [], { PATH: path });
    const result = run(
      ["y", "j\r"],
      "create",
      "demo",
      "--features",
      "none",
      "--no-integrations",
      "--package-manager",
      "npm",
      "--no-install",
      "--no-setup",
    );
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /GitHub CLI is missing/);
    assert.match(result.output, /Demo is ready/);
  },
);

test("setup can be deferred before touching Vercel or writing progress", {
  skip: process.platform === "win32",
}, () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--features",
    "billing,deploy",
    "--integrations",
    "notion,vercel",
  ]);
  const path = fakeBin({ vercel: "touch called; exit 1" });
  const result = terminalCli(cwd, path)(["ddn"], "setup", "demo");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Set up later/);
  assert.match(result.output, /Local webhook secret/);
  assert.match(result.output, /Resume setup/);
  assert.doesNotMatch(result.output, /Setup plan|Run this step/);
  assert.ok(!existsSync(join(target, "called")));
  assert.ok(!existsSync(join(target, ".vercel")));
});

test("Marketplace output keeps approval prompts and warnings, then compacts a split receipt", async () => {
  const { marketplaceOutput } = await import("../src/setup/marketplace.ts");
  const dashboard =
    "https://vercel.com/d/dashboard/integrations/neon/abc/resources/store_example";
  let shown = "";
  const receipt = marketplaceOutput((data) => {
    shown += data;
  });
  receipt.data(
    "Installing Neon by Neon under demo-team\r\nVisit https://vercel.com/approve\r\nContinue? (y/N) ",
  );
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.match(
    shown,
    /Visit https:\/\/vercel.com\/approve[\s\S]*Continue\? \(y\/N\)/,
  );
  receipt.data("\r\n> \x1b[32mSuccess! Neon successfully provis");
  receipt.data(
    "ioned: my-startup\x1b[0m\r\n>    Guide: Run `vercel integration guide neon` for getting started guides and code snippets\r\n",
  );
  receipt.data(
    `>    Dashboard: ${dashboard}\r\n> my-startup successfully connected to my-startup-mx4h\r\nWarning: check plan\r\n`,
  );
  receipt.data("Error: approval failed");
  receipt.flush();
  assert.doesNotMatch(
    shown,
    /Installing Neon by|successfully|Guide:|Dashboard:|store_example/,
  );
  assert.match(shown, /Warning: check plan[\s\S]*Error: approval failed/);
  assert.deepEqual(receipt.resource, {
    name: "my-startup",
    project: "my-startup-mx4h",
    dashboard,
  });
});

test("interactive Neon install shows one verified result with a dashboard link", {
  skip:
    !["darwin", "linux"].includes(process.platform) ||
    !existsSync("/usr/bin/script"),
}, () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--features",
    "none",
    "--no-integrations",
  ]);
  fakeDependencies(target);
  mkdirSync(join(target, ".vercel"));
  writeFileSync(
    join(target, ".vercel", "project.json"),
    JSON.stringify({
      projectId: "prj_demo",
      orgId: "team_demo",
      projectName: "demo-abcd",
    }),
  );
  const path = fakeBin({
    vercel: `case "$1 $2" in
      "whoami "*) echo tester;;
      "env ls")
        if test -f ready; then echo '{"envs":[{"key":"DATABASE_URL"}]}'
        else echo '{"envs":[]}'; fi;;
      "install neon")
        test -t 0 && test -t 1 || exit 1
        echo 'Installing Neon by Neon under my-team'
        echo '> Success! Neon successfully provisioned: demo'
        echo '>    Dashboard: https://vercel.com/d/dashboard/integrations/neon/abc/resources/store_demo'
        echo '> demo successfully connected to demo-abcd'
        touch ready;;
      ${linkedCommands}
      *) exit 1;;
    esac`,
  });
  const run = terminalCli(cwd, path, [], {
    TEST_VERCEL_TERMINAL: "1",
    TERM: "xterm",
  });
  const result = run(["\r", "\r", "", "jj\r"], "setup", "demo");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Setup paused/);
  assert.equal(
    result.output.match(/Neon connected/g)?.length,
    1,
    result.output,
  );
  assert.match(
    result.output,
    /Database +demo[\s\S]*Project +demo-abcd · Development/,
  );
  assert.match(result.output, /store_demo.*Open dashboard/);
  assert.doesNotMatch(
    stripVTControlCharacters(result.output),
    /successfully connected|successfully provisioned|store_demo/,
  );
});

test("initial schema output summarizes only known additions and preserves prompts", async () => {
  const { schemaOutput } = await import("../src/setup/schema-output.ts");
  let shown = "";
  const filter = schemaOutput((data) => {
    shown += data;
  });
  const sql = [
    "Reading config file '/app/drizzle.config.ts'",
    " Warning  You are about to execute current statements:",
    'CREATE TABLE "account" (',
    '  "id" text PRIMARY KEY NOT NULL',
    ");",
    'CREATE INDEX "account_idx" ON "account" USING btree ("id");',
    'ALTER TABLE "account" ADD CONSTRAINT "user_id_fk" FOREIGN KEY ("id") REFERENCES "user"("id");',
    "[✓] Changes applied",
    "",
  ].join("\r\n");
  filter.data(sql.slice(0, 98));
  filter.data(sql.slice(98));
  filter.flush();
  assert.match(shown, /1 table · 1 index · 1 foreign key/);
  assert.doesNotMatch(shown, /CREATE|ALTER|config|Changes applied/);
  shown = "";
  const warning =
    '(node:123) Warning: SECURITY WARNING: certificate error\nDROP TABLE "account";\nError: failed\n';
  filter.data(warning);
  filter.flush();
  assert.equal(shown, warning);
  const prompt = "\u001b[31mData loss. Do you want to continue?\u001b[0m";
  filter.data(prompt);
  assert.equal(shown, warning + prompt);
});

function assertBillingPlans(output) {
  assert.match(output, /Free is built in\./);
  assert.match(output, /Free +\$0\/mo +· 50K tokens/);
  assert.match(output, /Pro +\$4\.99\/mo +· 500K tokens/);
  assert.match(output, /Team +\$19\.99\/mo +· 3M tokens/);
}

test("interactive billing shows prices and webhook destinations before any Stripe writes", {
  skip:
    !["darwin", "linux"].includes(process.platform) ||
    !existsSync("/usr/bin/script"),
}, () => {
  for (const deploy of [true, false]) {
    const f = recoveryFixture({
      deploy,
      commands: `"env ls") echo '{"envs":[{"key":"DATABASE_URL"},{"key":"STRIPE_SECRET_KEY"}]}';;`,
      probe:
        'import {existsSync} from "node:fs"; process.exit(existsSync("done")?0:3)',
      push: `test -t 1 && test "$DATABASE_URL" = postgres://localhost/demo || exit 1
echo ' Warning  You are about to execute current statements:'
echo 'CREATE TABLE "account" ('
echo '  "id" text PRIMARY KEY NOT NULL'
echo ');'
touch done`,
    });
    const metadata = join(f.target, ".ai-startup.json");
    const state = JSON.parse(readFileSync(metadata, "utf8"));
    state.features.push("billing");
    writeFileSync(metadata, JSON.stringify(state));
    writeFileSync(
      join(f.target, ".env.local"),
      "DATABASE_URL=postgres://localhost/demo\nSTRIPE_SECRET_KEY=sk_live_fixtureonly\nBETTER_AUTH_SECRET=local-value\n",
    );
    const run = terminalCli(f.cwd, f.directory, [], {
      TEST_VERCEL_TERMINAL: "1",
      TERM: "xterm",
    });
    // Child Node processes run from the generated app.
    writeFileSync(join(f.target, "terminal.mjs"), "");
    const result = run(["\r", "\r", "\r", "", "j\r", "jj\r"], "setup", "demo");
    const output = stripVTControlCharacters(result.output);
    assert.equal(result.status, 0, output);
    assert.match(output, /Schema changes +1 table/, output);
    assert.match(output, /Database schema verified/, output);
    assertBillingPlans(output);
    assert.match(
      output,
      /Set up Stripe webhooks[\s\S]*Live Stripe account[\s\S]*Local +\.env\.local/,
      output,
    );
    if (deploy) assert.match(output, /Hosted +Vercel · Preview and Production/);
    else assert.doesNotMatch(output, /Hosted +Vercel/);
    assert.match(output, /Endpoint +\/api\/billing\/webhook[\s\S]*D commands/);
    assert.doesNotMatch(
      output,
      /CREATE TABLE|sk_live_fixture|stripe prices|stripe listen|webhook_endpoints create|--enabled-events/,
    );
    assert.doesNotMatch(f.calls(), /env add|^deploy/m);
  }
});

test("interactive setup groups connections and missing secrets, then verifies the deployment", {
  skip: process.platform === "win32",
}, () => {
  for (const ready of [true, false]) {
    const f = recoveryFixture({
      probe: "process.exit(0)",
      commands: `
      "connect list") echo '{"connectors":[{"uid":"vercel/demo","projects":[]}]}';;
      "connect create") echo "Authorize in your browser"; echo "> Created connector notion/demo";;
      "connect attach") exit 0;;
      "env ls")
        if test "$4" = preview || test -f stored; then echo '{"envs":[{"key":"DATABASE_URL"},{"key":"BETTER_AUTH_SECRET"}]}'
        else echo '{"envs":[{"key":"DATABASE_URL"}]}'; fi;;
      "env add") read -r value && test -n "$value" && touch stored;;
      "deploy --dry") echo '{"files":[{"path":"package.json"}]}';;
      "deploy --scope") echo "https://app.vercel.app";;
      "api /v13/deployments/app.vercel.app") echo '{"projectId":"prj_demo","readyState":"${ready ? "READY" : "BUILDING"}","target":"production"}';;`,
    });
    const metadata = join(f.target, ".ai-startup.json");
    const state = JSON.parse(readFileSync(metadata, "utf8"));
    state.connections = ["notion", "vercel"];
    state.connectName = "demo";
    if (!state.features.includes("integrations"))
      state.features.push("integrations");
    writeFileSync(metadata, JSON.stringify(state));
    writeFileSync(join(f.target, "terminal.mjs"), "");
    const run = terminalCli(f.cwd, f.directory);
    const result = run(Array(7).fill("\r"), "setup", "demo");
    const output = stripVTControlCharacters(result.output);
    assert.equal(result.status, ready ? 0 : 1, output);
    assert.match(
      output,
      /Connect Notion +Browser approval[\s\S]*Connector +notion\/demo[\s\S]*Access +Search[\s\S]*D commands/,
      output,
    );
    assert.match(
      output,
      /Authorize in your browser[\s\S]*Notion connected · demo/,
    );
    assert.match(
      output,
      /Connect Vercel[\s\S]*existing team connector[\s\S]*Connector +vercel\/demo/,
    );
    assert.match(
      output,
      /Store deployment secrets on Vercel[\s\S]*Variable +BETTER_AUTH_SECRET\n +Save to +Production\n/,
    );
    assert.doesNotMatch(
      output,
      /Created connector|vercel connect create|vercel env add|vercel deploy --scope|local-value|[0-9a-f]{64}/,
    );
    assert.match(
      output,
      /Deploy to Vercel[\s\S]*first deploy may go to Production[\s\S]*Deploying to Vercel[\s\S]*0:00/,
    );
    assert.equal(f.calls().match(/^env add /gm)?.length, 1);
    assert.match(
      f.calls(),
      /env add BETTER_AUTH_SECRET --environment production --sensitive/,
    );
    assert.equal(f.calls().match(/^deploy --scope/gm)?.length, 1);
    if (ready) {
      assert.match(output, /Production ready[\s\S]*https:\/\/app.vercel.app/);
      assert.equal(output.match(/https:\/\/app.vercel.app/g)?.length, 1);
    } else {
      assert.doesNotMatch(output, /Production ready|https:\/\/app.vercel.app/);
      assert.match(output, /Waiting for Vercel to confirm readiness/);
    }
  }
});

test("interactive dry run browses one card at a time and makes no service calls or project writes", {
  skip: process.platform === "win32",
}, () => {
  const cwd = workspace();
  const target = generate(join(cwd, "demo"), [
    "--features",
    "billing,deploy",
    "--integrations",
    "notion,vercel",
  ]);
  mkdirSync(join(target, ".vercel"));
  writeFileSync(
    join(target, ".vercel/project.json"),
    JSON.stringify({
      projectId: "prj_demo",
      orgId: "team_demo",
      projectName: "demo-linked",
    }),
  );
  const trap = `touch "${join(cwd, "called")}"; exit 1`;
  const path = fakeBin({ vercel: trap, stripe: trap, npm: trap, pnpm: trap });
  const inspect = () =>
    readdirSync(target, { recursive: true }).map((file) => [
      file,
      statSync(join(target, file)).mtimeMs,
    ]);
  const before = inspect();
  const run = terminalCli(cwd, path);
  const result = run(["\r", "\r".repeat(11)], "setup", "demo", "--dry-run");
  const plain = stripVTControlCharacters(result.output);
  assert.equal(result.status, 0, plain);
  assert.match(plain, /Dry run[\s\S]*demo-linked[\s\S]*1 \/ 11/, plain);
  assert.deepEqual(
    Array.from(
      plain.matchAll(
        /❯ (Marketplace|Database|AI models|Payments|Integrations|Deployment)/g,
      ),
      (match) => match[1],
    ),
    [
      "Marketplace",
      "Marketplace",
      "Database",
      "Database",
      "AI models",
      "Payments",
      "Payments",
      "Integrations",
      "Integrations",
      "Deployment",
      "Deployment",
    ],
  );
  assert.match(
    plain,
    /Set up Neon Postgres[\s\S]*Connect Stripe[\s\S]*Sync development settings[\s\S]*Apply the database schema[\s\S]*AI Gateway · Free tier models/,
  );
  assert.match(
    plain,
    /Add credits in Vercel to use other models\.[\s\S]*Primary +google\/gemini-2\.5-flash[\s\S]*Fallback +openai\/gpt-5-mini/,
  );
  assertBillingPlans(plain);
  assert.match(plain, /Set up Stripe webhooks[\s\S]*Hosted +Vercel/);
  assert.match(
    plain,
    /Connect Notion[\s\S]*Connect Vercel[\s\S]*Save to +Preview and Production[\s\S]*11 \/ 11[\s\S]*Deploy to Vercel[\s\S]*Preview closed. Nothing changed./,
  );
  assert.doesNotMatch(
    plain,
    /Vercel CLI is installed|Linked to|vercel install|stripe prices|--scope|Run this step|Apply these steps|skipped/,
  );
  const details = run(["\r", "d\u001b[Cq"], "setup", "demo", "--dry-run");
  assert.match(details.output, /vercel install neon[\s\S]*--scope team_demo/);
  assert.doesNotMatch(details.output, /vercel install stripe/);
  const prices = run(
    ["\r", `${"\r".repeat(5)}dq`],
    "setup",
    "demo",
    "--dry-run",
  );
  assert.match(prices.output, /--name Pro[\s\S]*--name Team/);
  assert.doesNotMatch(prices.output, /--name Free|free_monthly/);
  assert.equal(existsSync(join(cwd, "called")), false);
  assert.deepEqual(inspect(), before);

  const agent = join(target, "agent/agent.ts");
  writeFileSync(
    agent,
    readFileSync(agent, "utf8").replace("openai/gpt-5-mini", "custom/other"),
  );
  const custom = run(
    ["\r", `${"\r".repeat(4)}q`],
    "setup",
    "demo",
    "--dry-run",
  );
  assert.match(custom.output, /AI Gateway model access[\s\S]*custom\/other/);
  assert.doesNotMatch(custom.output, /Free tier models|Add credits/);
});
