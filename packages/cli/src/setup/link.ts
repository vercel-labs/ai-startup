// Vercel owns team, project and remote selection. Keep those prompts interactive.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { emitKeypressEvents } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import { binaryChoices, type PromptStreams } from "../tui/prompt.ts";
import { marketplaceOutput } from "./marketplace.ts";
import { run } from "./process.ts";
import { schemaOutput } from "./schema-output.ts";

export function repositoryRoot(directory: string): string | undefined {
  let current = resolve(directory);
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

const deployOnPush =
  /Connect this Git repository to automatically deploy changes on every push\?\s*\(y\/N\)\s*$/i;

// Give each child a real terminal so that it still offers the same prompts while
// we relay keys. No transcript is saved. Keep project names out of shell code.
function terminalCommand(argv: string[], rows: number, columns: number) {
  const script = "/usr/bin/script";
  if (!existsSync(script)) return;
  const size = `stty rows ${rows} cols ${columns}`;
  if (process.platform === "darwin") {
    // BSD script rejects a Node socket on stdin. cat supplies a Unix pipe.
    return {
      command: "/bin/bash",
      args: [
        "-c",
        'exec /usr/bin/script -q /dev/null "$@" < <(/bin/cat)',
        "sh",
        "/bin/sh",
        "-c",
        `${size}; exec "$@"`,
        "sh",
        ...argv,
      ],
    };
  }
  if (process.platform === "linux") {
    // util-linux script takes a command string, so quote each argument.
    const args = argv.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`);
    return {
      command: script,
      args: ["-qec", `${size}; exec ${args.join(" ")}`, "/dev/null"],
    };
  }
}

export function runVercelInteractive(
  cwd: string,
  argv: string[],
  interactive: boolean,
  streams?: PromptStreams,
) {
  return runInTerminal(cwd, "vercel", argv, interactive, undefined, streams);
}

export function runSchemaPush(
  cwd: string,
  command: string,
  argv: string[],
  env: Record<string, string | undefined>,
) {
  return runInTerminal(cwd, command, argv, true, env);
}

async function runInTerminal(
  cwd: string,
  command: string,
  argv: string[],
  interactive: boolean,
  env?: Record<string, string | undefined>,
  { input, output }: PromptStreams = {
    input: process.stdin,
    output: process.stderr,
  },
) {
  const terminal =
    interactive &&
    input.isTTY &&
    output.isTTY &&
    process.env.TERM !== "dumb" &&
    terminalCommand(
      [command, ...argv],
      output.rows || 24,
      output.columns || 80,
    );
  if (!terminal) return run(command, argv, { cwd, env, interactive: true });

  const child = spawn(terminal.command, terminal.args, {
    cwd,
    env: {
      ...process.env,
      ...env,
      SHELL: "/bin/sh",
      NO_COLOR: "1",
      FORCE_COLOR: undefined,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const wasRaw = input.isRaw;
  const wasPaused = !input.readableFlowing;
  let tail = "";
  let selected: boolean | undefined;
  let interrupted = false;
  let nativeYes = false;
  let gitPromptShown = false;

  function draw() {
    const hint = output.columns >= 48 ? "    ← → choose   Enter confirm" : "";
    output.write(`\r\u001B[2K  ${binaryChoices(selected === true)}${hint}`);
  }

  function clear() {
    if (selected !== undefined) {
      output.write("\r\u001B[2K\u001B[A");
      selected = undefined;
    }
  }

  function onKey(text: string, key: { name?: string; sequence?: string }) {
    const sequence = key.sequence ?? text;
    if (!sequence) return;
    if (sequence === "\u0003") interrupted = true;
    if (selected !== undefined) {
      if (["left", "right", "up", "down", "tab"].includes(key.name ?? "")) {
        selected = !selected;
        draw();
        return;
      }
      const answer = selected;
      clear();
      if (key.name === "return" && answer !== nativeYes) {
        child.stdin.write(answer ? "y\r" : "n\r");
        return;
      }
    }
    tail = "";
    child.stdin.write(sequence);
  }

  // Only add controls when Vercel actually asks a binary question. Prompts
  // can be styled and split across chunks. Other input passes straight through.
  child.stdout.setEncoding("utf8");
  function relay(data: string) {
    const visible = stripVTControlCharacters(data);
    if (selected !== undefined && visible.trim()) clear();
    output.write(data);
    if (selected !== undefined) return;
    tail = (tail + data).slice(-512);
    const prompt = stripVTControlCharacters(tail);
    const match = /\?\s*\((y\/N|Y\/n)\)([ \t]*)$/.exec(prompt);
    if (match) {
      nativeYes = match[1] === "Y/n";
      const gitPrompt = deployOnPush.test(prompt.replace(/\s+/g, " "));
      gitPromptShown ||= gitPrompt;
      selected = nativeYes || gitPrompt;
      if (selected !== nativeYes) {
        // The native hint may already span several writes. Overwrite it in
        // place so it agrees with the choice Enter will send to Vercel.
        const hint = `(Y/n)${match[2]}`;
        output.write(`\u001B[${hint.length}D${hint}`);
      }
      tail = "";
      output.write("\n");
      draw();
    }
  }
  const receipt =
    command === "vercel" && argv[0] === "install"
      ? marketplaceOutput(relay)
      : undefined;
  const filter =
    command === "vercel" ? receipt : schemaOutput((data) => output.write(data));
  child.stdout.on("data", filter?.data ?? relay);
  // A final key can race the child's exit.
  child.stdin.on("error", () => child.kill());
  emitKeypressEvents(input);
  input.setRawMode(true);
  input.on("keypress", onKey);
  input.resume();
  try {
    const code = await new Promise<number>((resolve) => {
      child.once("error", () => resolve(127));
      child.once("close", (status) => resolve(status ?? 1));
    });
    filter?.flush();
    return {
      code,
      cancelled: interrupted || code === 130,
      gitPromptShown,
      resource: receipt?.resource,
    };
  } finally {
    clear();
    input.off("keypress", onKey);
    input.setRawMode(wasRaw);
    if (wasPaused) input.pause();
    output.write("\u001B[?25h");
  }
}
