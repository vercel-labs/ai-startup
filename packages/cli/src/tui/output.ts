// Non-interactive output: banners, notes, spinners, and the step ledger. These
// all write plain lines so a piped log reads the same as the terminal session.

import { cliCommand } from "../setup/process.ts";
import { bold, S, SPINNER_FRAMES, width, wrapText } from "./ansi.ts";
import {
  formatRows,
  inset,
  masthead,
  type ProjectReview,
  panelWidth,
  type Row,
  reviewRows,
  surface,
} from "./layout.ts";

let sink: NodeJS.WriteStream = process.stdout;

/**
 * Send narration to stderr so stdout can carry machine-readable output alone.
 * The user still sees the same session; only the pipe changes.
 */
export function narrateToStderr() {
  sink = process.stderr;
}

function columns(): number {
  return Math.max(32, Math.min(sink.columns || 80, 100));
}

function write(line: string) {
  sink.write(`${line}\n`);
}

export function intro(command: string, context?: string) {
  const title = `${masthead(columns())} ${bold(command)}`;
  if (context && width(title) + context.length + 5 <= columns())
    write(`${title}  ·  ${context}`);
  else {
    write(title);
    if (context) log(context);
  }
}

export function table(title: string, rows: Row[]) {
  if (!rows.length) return;
  heading(title);
  for (const row of formatRows(rows, columns())) write(row);
}

export function preview(plan: ProjectReview) {
  const size = panelWidth(sink.columns) - inset;
  write(surface(reviewRows(plan, size, "preview")));
}

export function diagnostic(
  name: string,
  status: "pass" | "fail" | "warning",
  detail: string,
) {
  const mark =
    status === "pass" ? S.success : status === "fail" ? S.failure : S.warning;
  const size = columns();
  const column = 25;
  if (size < column + 20 || width(name) >= column) {
    tagged(mark, name, detail);
    return;
  }
  const indent = column + width(mark) + 1;
  const [first, ...rest] = wrapText(detail, size - indent);
  write(`${bold(mark)} ${name.padEnd(column)}${first ?? ""}`);
  for (const part of rest) write(" ".repeat(indent) + part);
}

export function ready(name: string, commands: string[], pending?: string) {
  if (pending) warn(`${name} was created. ${pending}`);
  else success(`${name} is ready.`);
  heading("Next steps");
  for (const entry of commands) line(bold(entry));
  line();
  log("Open the local URL printed by the development server.");
  log("See SETUP.md for any steps you skipped.");
  heading("Extend your app");
  line(bold(cliCommand(["add"])));
}

/** Keep the consequences and the command together above the action buttons. */
export function setupStep(step: {
  title: string;
  detail?: string;
  aside?: string;
  command?: string | readonly string[];
}) {
  heading(step.title);
  if (step.detail) log(step.detail);
  if (step.aside) log(step.aside, "quiet");
  if (step.command) command(step.command);
}

export function outro(message: string) {
  write("");
  write(wrapText(message, columns()).join("\n"));
}

export function line(text = "") {
  write(text ? `  ${text}` : "");
}

export function log(text: string, tone: "body" | "quiet" = "body") {
  const indent = tone === "quiet" ? "    " : "  ";
  for (const part of wrapText(text, columns() - indent.length)) {
    write(indent + part);
  }
}

function tagged(symbol: string, title: string, body?: string) {
  const indent = " ".repeat(width(symbol) + 1);
  const parts = wrapText(title, columns() - indent.length);
  for (const [i, part] of parts.entries())
    write((i ? indent : `${symbol} `) + part);
  if (body) log(body);
}

export const success = (title: string, body?: string) =>
  tagged(bold(S.success), title, body);
export const failure = (title: string, body?: string) =>
  tagged(bold("Error:"), title, body);
export const warn = (title: string, body?: string) =>
  tagged(bold("Warning:"), title, body);
export const info = (title: string, body?: string) =>
  tagged(bold(S.info), title, body);
export const skipped = (title: string, body?: string) =>
  tagged(S.skipped, title, body);

/**
 * Fits a command into `maxWidth` columns. It stays one line when it fits, and
 * otherwise breaks on spaces once the line is full, not before every flag.
 */
export function presentCommand(command: string, maxWidth = 10_000): string[] {
  const max = Math.max(8, maxWidth);
  const words = command.split(" ").flatMap((word) => breakWord(word, max));
  return wrapText(words.join(" "), max);
}

/** A token wider than the frame is split so it cannot paint past the border. */
function breakWord(word: string, max: number): string[] {
  if (width(word) <= max) return [word];
  const parts: string[] = [];
  let rest = word;
  while (width(rest) > max) {
    parts.push(rest.slice(0, max));
    rest = rest.slice(max);
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Leave commands intact in logs so a copied line runs as printed. */
export function command(argv: string | readonly string[]) {
  const commands = typeof argv === "string" ? [argv] : argv;
  for (const entry of commands) {
    const lines = sink.isTTY ? presentCommand(entry, columns() - 4) : [entry];
    for (const [i, part] of lines.entries()) line((i ? "  " : "") + bold(part));
  }
}

export interface Spinner {
  update(message: string): void;
  stop(
    message?: string,
    status?: "success" | "failure" | "warn" | "plain",
  ): void;
}

export function spinner(message: string, transient = false): Spinner {
  let current = message;
  let frame = 0;
  let painted = false;

  const isTTY = Boolean(sink.isTTY);
  const clear = () => {
    if (painted && isTTY) sink.write("\u001B[2K\r");
    painted = false;
  };
  const paint = () => {
    if (!isTTY) return;
    clear();
    const glyph = SPINNER_FRAMES[frame % SPINNER_FRAMES.length];
    sink.write(
      `   ${glyph}  ${current.slice(0, Math.max(1, (sink.columns || 80) - 7))}`,
    );
    painted = true;
    frame += 1;
  };

  if (isTTY) paint();
  else line(current);

  const timer = isTTY ? setInterval(paint, 90) : undefined;
  timer?.unref?.();

  return {
    update(next: string) {
      current = next;
      if (!isTTY) line(next);
    },
    stop(
      final?: string,
      status: "success" | "failure" | "warn" | "plain" = "success",
    ) {
      if (timer) clearInterval(timer);
      clear();
      if (transient && isTTY && status === "success") return;
      const text = final ?? current;
      const symbol =
        status === "success"
          ? bold(S.success)
          : status === "failure"
            ? bold(S.failure)
            : status === "warn"
              ? bold(S.warning)
              : S.info;
      tagged(symbol, text);
    },
  };
}

// Only wrap quiet work. Prompts and interactive subprocesses own the terminal.
export async function withProgress<T>(
  message: string,
  work: Promise<T>,
): Promise<T> {
  if (!sink.isTTY) return work;
  let progress: Spinner | undefined;
  const timer = setTimeout(() => {
    progress = spinner(message, true);
  }, 200);
  timer.unref();
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    progress?.stop();
  }
}

export function heading(text: string) {
  line();
  write(bold(text));
}

export function bullet(text: string, symbol = S.arrow) {
  const parts = wrapText(text, columns() - 8);
  line(`${symbol} ${parts[0] ?? ""}`);
  for (const part of parts.slice(1)) line(`  ${part}`);
}
