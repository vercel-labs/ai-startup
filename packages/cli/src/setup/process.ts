// Setup lets people review commands before running them. Keep sensitive
// values out of argv, which other processes on the machine can see.

import { statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import spawn from "cross-spawn";
import { VERSION } from "../version.ts";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  /** The command could not be started at all. */
  missing: boolean;
  /** Interrupted, almost always because the user pressed Ctrl+C. */
  cancelled: boolean;
}

export interface RunOptions {
  cwd: string;
  /** Inherit the terminal so the child can prompt and render its own UI. */
  interactive?: boolean;
  /**
   * Tee an interactive child's output: it still reaches the terminal, but it is
   * also recorded so the caller can read what the command reported. Without
   * this an interactive run has empty `stdout`/`stderr`, which turns any check
   * over them into a check that silently never runs.
   *
   * stdin stays on the real terminal, which is where prompts read from.
   */
  capture?: boolean;
  /** Change only what is displayed. Keep the complete streams for verification. */
  filterOutput?: (text: string) => string;
  /** Written to the child's stdin and never logged. */
  stdin?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

let verbose = false;
export function setVerbose(enabled: boolean) {
  verbose = enabled;
}

let childTerminal: NodeJS.WriteStream = process.stdout;

/**
 * Show interactive children's stdout on stderr, so the walkthrough's own
 * stdout can carry machine-readable output alone.
 */
export function sendChildOutputToStderr() {
  childTerminal = process.stderr;
}

export function run(
  command: string,
  argv: string[],
  options: RunOptions,
): Promise<RunResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, argv, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      // Both output streams are teed, because the Vercel CLI reports progress
      // and results on stderr and reserves stdout for data.
      stdio: options.interactive
        ? options.capture
          ? ["inherit", "pipe", "pipe"]
          : ["inherit", childTerminal, "inherit"]
        : [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      if (options.interactive)
        childTerminal.write(options.filterOutput?.(text) ?? chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      if (options.interactive)
        process.stderr.write(options.filterOutput?.(text) ?? chunk);
    });

    if (options.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => {}); // A command can exit before consuming stdin.
      child.stdin.end(options.stdin);
    }

    let force: NodeJS.Timeout | undefined;
    let timedOut = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          force = setTimeout(() => child.kill("SIGKILL"), 3000);
          force.unref();
        }, options.timeoutMs)
      : undefined;

    // Ctrl+C goes to every process in the foreground group, so without this the
    // supervising walkthrough would exit alongside the one step the user meant
    // to abandon. Ignoring it here lets the child take the signal and hand
    // control back, so the caller can offer to skip, retry, or stop.
    const ignoreInterrupt = () => {};
    if (options.interactive) process.on("SIGINT", ignoreInterrupt);

    let finished = false;
    const finish = (result: RunResult) => {
      if (finished) return;
      finished = true;
      if (force) clearTimeout(force);
      if (timedOut) result.code = 124;
      if (verbose)
        process.stderr.write(
          `   ·  ${command}  ${Date.now() - started}ms  exit ${result.code}\n`,
        );
      if (timer) clearTimeout(timer);
      if (options.interactive) process.off("SIGINT", ignoreInterrupt);
      resolve(result);
    };

    child.on("error", (error: NodeJS.ErrnoException) => {
      finish({
        code: 127,
        stdout,
        stderr: error.message,
        missing: error.code === "ENOENT",
        cancelled: false,
      });
    });
    child.on("close", (code, signal) => {
      // A child that catches SIGINT itself exits 130 rather than dying by it.
      const interrupted = !timedOut && (signal === "SIGINT" || code === 130);
      finish({
        code: code ?? (signal ? 130 : 1),
        stdout,
        stderr,
        missing: false,
        cancelled: interrupted,
      });
    });
  });
}

export function transientReadFailure(result: RunResult) {
  return (
    !result.cancelled &&
    !result.missing &&
    result.code !== 0 &&
    (result.code === 124 ||
      /ECONNRESET|EAI_AGAIN|ETIMEDOUT|HTTP (?:408|50[0234])\b/i.test(
        result.stderr,
      ))
  );
}

// Only callers that perform a read use this wrapper. A timeout on a write
// says nothing about whether the provider received it.
export async function readVercel(
  cwd: string,
  argv: string[],
  timeoutMs = 20000,
) {
  for (let attempt = 0; ; attempt++) {
    const result = await run("vercel", argv, { cwd, timeoutMs });
    if (attempt === 2 || !transientReadFailure(result)) return result;
    await wait(500 * 2 ** attempt);
  }
}

/** Renders argv the way a user would type it, quoting only what needs it. */
export function formatCommand(command: string, argv: string[]): string {
  const quoted = argv.map((argument) =>
    /^[\w@./:=-]+$/.test(argument) ? argument : JSON.stringify(argument),
  );
  return [command, ...quoted].join(" ");
}

/** Keep a local launcher usable after cd. npm's transient cache may disappear. */
export function cliCommand(argv: string[]) {
  const entry = process.argv[1];
  if (!entry || /[\\/]_npx[\\/]/.test(entry))
    return formatCommand("npx", [`ai-startup@${VERSION}`, ...argv]);
  return formatCommand("node", [resolve(entry), ...argv]);
}

export function browserOpener() {
  if (
    process.platform === "linux" &&
    !process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY
  )
    return null;
  return which(
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "rundll32"
        : "xdg-open",
  );
}

/** Only use for public provider pages or the private local handoff file. */
export async function openBrowser(cwd: string, target: string) {
  const opener = browserOpener();
  if (!opener) return false;
  const opened = await run(
    opener,
    process.platform === "win32"
      ? ["url.dll,FileProtocolHandler", target]
      : [target],
    { cwd, timeoutMs: 15000 },
  );
  return opened.code === 0;
}

export function which(command: string): string | null {
  const paths = (process.env.PATH ?? "").split(delimiter);
  const extensions =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")
      : [""];
  for (const directory of paths) {
    if (!directory) continue;
    for (const extension of extensions) {
      const candidate = join(directory, command + extension);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // keep looking
      }
    }
  }
  return null;
}
