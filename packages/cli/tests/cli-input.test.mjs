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

function terminalCli(cwd, binPath, items = []) {
  // Drive the bundled CLI with one answer per prompt and no live registry.
  writeFileSync(
    join(cwd, "terminal.mjs"),
    `
    import { PassThrough } from "node:stream";
    const input = new PassThrough();
    const answers = [...process.env.ANSWERS];
    input.isTTY = process.stdout.isTTY = true;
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
        ANSWERS: answers,
        NODE_OPTIONS: "--import=./terminal.mjs",
        PATH: `${binPath}:${process.env.PATH}`,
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
  const { runLink } = await import("../src/setup/link.ts");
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
    const result = await runLink(cwd, ["link", "--project", "demo"], true, {
      input,
      output,
    });
    assert.equal(result.code, 0, drawn);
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
  "integration list") echo '{"resources":[]}';;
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
  const result = terminalCli(cwd, path)("\r\r", "setup", "demo");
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
  "whoami "*) echo tester;;
  ${commands}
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

test("a failed or empty environment pull preserves the original file and blocks SQL", () => {
  for (const command of [
    'echo "DATABASE_URL=broken" > "$3"; exit 1',
    'echo "# empty" > "$3"',
  ]) {
    const f = recoveryFixture({ commands: `"env pull") ${command};;` });
    const file = join(f.target, ".env.local");
    const original = readFileSync(file, "utf8");
    const r = f.execute();
    assert.equal(r.status, 1);
    assert.equal(readFileSync(file, "utf8"), original);
    assert.deepEqual(
      r.report.outcomes
        .filter((step) => step.status === "blocked")
        .map((step) => step.id),
      ["db-push", "deploy"],
    );
    assert.doesNotMatch(f.calls(), /db:push|deploy/);
    assert.doesNotMatch(r.output, /local-value/);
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
  // Create, set up Slack, accept the default to leave pending, defer Vercel.
  const result = run(
    "yy\rn",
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
  assert.match(result.output, /Set up Vercel now/);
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

test("agent mode hands off Neon without an install or deployment, even with --yes", () => {
  const f = recoveryFixture({
    commands: `"env ls") echo '{"envs":[{"key":"IGNORED","value":"sensitive-redacted"}]}';;`,
  });
  const r = f.execute(["setup", "demo", "--agent", "--yes", "--allow-deploy"]);
  assert.equal(r.status, 0, r.output);
  assert.equal(r.report.ok, false);
  assert.equal(r.report.status, "waiting_for_user");
  assert.equal(r.report.step, "neon");
  assert.equal(r.report.action.url, "https://vercel.com/marketplace/neon");
  assert.equal(r.report.action.teamId, "team_demo");
  assert.doesNotMatch(r.output, /sensitive-redacted/);
  assert.doesNotMatch(
    f.calls(),
    /install neon|env pull|db:push|env add|deploy/,
  );
  assert.deepEqual(
    JSON.parse(
      readFileSync(join(f.target, ".vercel/ai-startup/progress.json"), "utf8"),
    ).pending,
    [],
  );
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

test("agent waits for Stripe separately and does not apply live changes with deployment approval", () => {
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
  assert.equal(
    first.report.action.url,
    "https://vercel.com/marketplace/stripe",
  );
  assert.doesNotMatch(
    f.calls(),
    /install stripe|env pull|db:push|env add|^deploy/m,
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
