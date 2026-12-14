// Running other people's CLIs. Two rules hold everywhere in here: the exact
// argv is shown before it runs, and nothing sensitive is ever passed in argv,
// because argv is visible to every process on the machine.

import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { delimiter, join } from "node:path";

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
  /** Written to the child's stdin and never logged. */
  stdin?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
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
      stdout += chunk.toString();
      if (options.interactive) childTerminal.write(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      if (options.interactive) process.stderr.write(chunk);
    });

    if (options.stdin !== undefined && child.stdin) {
      child.stdin.end(options.stdin);
    }

    let timedOut = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
        }, options.timeoutMs)
      : undefined;

    // Ctrl+C goes to every process in the foreground group, so without this the
    // supervising walkthrough would exit alongside the one step the user meant
    // to abandon. Ignoring it here lets the child take the signal and hand
    // control back, so the caller can offer to skip, retry, or stop.
    const ignoreInterrupt = () => {};
    if (options.interactive) process.on("SIGINT", ignoreInterrupt);

    const finish = (result: RunResult) => {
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

/** Renders argv the way a user would type it, quoting only what needs it. */
export function formatCommand(command: string, argv: string[]): string {
  const quoted = argv.map((argument) =>
    /^[\w@./:=-]+$/.test(argument) ? argument : JSON.stringify(argument),
  );
  return [command, ...quoted].join(" ");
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
