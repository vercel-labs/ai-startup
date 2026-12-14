// Non-interactive output: banners, notes, spinners, and the step ledger. These
// all write plain lines so a piped log reads the same as the terminal session.

import {
  bold,
  cyan,
  dim,
  gray,
  green,
  red,
  S,
  SPINNER_FRAMES,
  width,
  wrapText,
  yellow,
} from "./ansi.ts";
import { wordmark } from "./wordmark.ts";

let sink: NodeJS.WriteStream = process.stdout;

/**
 * Send narration to stderr so stdout can carry machine-readable output alone.
 * The user still sees the same session; only the pipe changes.
 */
export function narrateToStderr() {
  sink = process.stderr;
}

function columns(): number {
  return Math.max(40, Math.min(sink.columns || 80, 100));
}

function write(line: string) {
  sink.write(`${line}\n`);
}

export interface IntroOptions {
  /** Short phrases for what the command produces, drawn as one divided row. */
  badges?: string[];
  /** One line under everything: version, scope, whatever identifies the run. */
  meta?: string;
}

export function intro(
  title: string,
  subtitle?: string,
  options: IntroOptions = {},
) {
  write("");
  // The wordmark carries no colour of its own: bold against whatever the
  // terminal's foreground is stays legible on a light theme and a dark one,
  // and the hierarchy below it is drawn in weight rather than hue.
  const art = wordmark(title);
  if (art && width(art[0]) <= columns() - 3) {
    write(`${gray(S.barStart)}  ${bold(art[0])}`);
    write(`${gray(S.bar)}  ${bold(art[1])}`);
  } else {
    write(`${gray(S.barStart)}  ${bold(title)}`);
  }
  if (subtitle) {
    line();
    for (const part of wrapText(subtitle, columns() - 6)) {
      write(`${gray(S.bar)}  ${part}`);
    }
  }
  if (options.badges?.length) {
    line();
    for (const part of divided(options.badges, columns() - 6)) {
      write(`${gray(S.bar)}  ${part}`);
    }
  }
  if (options.meta) {
    line();
    for (const part of wrapText(options.meta, columns() - 6)) {
      write(`${gray(S.bar)}  ${gray(part)}`);
    }
  }
}

/** One row of labels separated by dots, wrapped onto as few lines as it needs. */
function divided(labels: string[], max: number): string[] {
  const separator = gray(" · ");
  const lines: string[] = [];
  let current: string[] = [];
  let used = 0;
  for (const label of labels) {
    const size = width(label) + (current.length === 0 ? 0 : 3);
    if (current.length > 0 && used + size > max) {
      lines.push(current.join(separator));
      current = [dim(label)];
      used = width(label);
      continue;
    }
    current.push(dim(label));
    used += size;
  }
  if (current.length > 0) lines.push(current.join(separator));
  return lines;
}

export function outro(message: string) {
  write(`${gray(S.bar)}`);
  write(`${gray(S.barEnd)}  ${message}`);
  write("");
}

export function line(text = "") {
  write(`${gray(S.bar)}${text ? `  ${text}` : ""}`);
}

export function log(text: string, tone: "body" | "quiet" = "body") {
  const paint = tone === "quiet" ? dim : (value: string) => value;
  for (const part of wrapText(text, columns() - 6)) {
    write(`${gray(S.bar)}  ${paint(part)}`);
  }
}

function tagged(symbol: string, title: string, body?: string) {
  write(`${gray(S.bar)}`);
  write(`${symbol}  ${title}`);
  if (body) {
    for (const part of wrapText(body, columns() - 6)) {
      write(`${gray(S.bar)}  ${dim(part)}`);
    }
  }
}

export const success = (title: string, body?: string) =>
  tagged(green(S.success), title, body);
export const failure = (title: string, body?: string) =>
  tagged(red(S.failure), title, body);
export const warn = (title: string, body?: string) =>
  tagged(yellow(S.warning), title, body);
export const info = (title: string, body?: string) =>
  tagged(cyan(S.info), title, body);
export const skipped = (title: string, body?: string) =>
  tagged(gray(S.skipped), gray(title), body);

/** A boxed block, used for plans, commands, and checklists. */
export function note(title: string, body: string) {
  const inner = columns() - 4;
  const lines = body.split("\n").flatMap((part) => wrapText(part, inner - 2));
  const contentWidth = Math.max(
    width(title) + 2,
    ...lines.map((part) => width(part)),
    20,
  );
  const top = `${gray(S.corner)}${gray(S.connect.repeat(1))} ${bold(title)} ${gray(
    S.connect.repeat(Math.max(1, contentWidth - width(title))),
  )}`;
  write(`${gray(S.bar)}`);
  write(top);
  for (const part of lines) {
    write(part === "" ? gray(S.bar) : `${gray(S.bar)}  ${part}`);
  }
  write(`${gray(S.corner)}${gray(S.connect.repeat(contentWidth + 4))}`);
}

/**
 * A `label   value` row for a note. A value too long for the row keeps to the
 * value column instead of wrapping back under the label.
 */
export function field(label: string, value: string, labelWidth = 17): string {
  const [first = "", ...rest] = wrapText(
    value,
    Math.max(20, columns() - 6 - labelWidth),
  );
  return [
    `${label.padEnd(labelWidth)}${first}`,
    ...rest.map((part) => `${" ".repeat(labelWidth)}${part}`),
  ].join("\n");
}

/**
 * Fits a command into `maxWidth` columns. It stays one line when it fits, and
 * otherwise breaks on spaces once the line is full, not before every flag.
 */
export function presentCommand(command: string, maxWidth = 10_000): string[] {
  const max = Math.max(8, maxWidth);
  const words = command.split(" ").flatMap((word) => breakWord(word, max));
  return wrapText(words.join(" "), max);
}

/**
 * First line fills the frame. A continuation is indented two spaces and
 * reflowed so the indent still lands inside the border.
 */
function wrapCommand(command: string, max: number): string[] {
  const lines = presentCommand(command, max);
  if (lines.length <= 1) return lines;
  const [first, ...rest] = lines;
  return [
    first!,
    ...presentCommand(rest.join(" "), Math.max(8, max - 2)).map(
      (line) => `  ${line}`,
    ),
  ];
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

/** Splits on spaces, keeping a double-quoted argument as one token. */
function tokenizeCommand(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    if (quoted) {
      current += char;
      if (char === "\\") {
        current += command[index + 1] ?? "";
        index += 1;
        continue;
      }
      if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      current += char;
      continue;
    }
    if (char === " ") {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);
  return tokens;
}

/**
 * A command framed the way a Vercel docs block is: the program name set into
 * the top rule, the invocation inside, wrapped so it stays within the frame.
 */
export function command(argv: string | readonly string[]) {
  const commands = typeof argv === "string" ? [argv] : [...argv];
  if (commands.length === 0) return;
  const program = tokenizeCommand(commands[0] ?? "")[0] || "command";
  // `│  │  ` is the walkthrough rail, the frame, and the padding. One column
  // stays free so a full line does not wrap again in the terminal.
  const textWidth = Math.max(16, columns() - 7);
  const inner = commands
    .flatMap((entry) => wrapCommand(entry, textWidth))
    .map((line) => `  ${line}`);
  const contentWidth = Math.max(
    width(program) + 4,
    ...inner.map((line) => width(line)),
  );
  const lead = `${S.barStart}${S.connect} ${program} `;
  const topRule = Math.max(1, contentWidth - width(lead) + 1);
  write(`${gray(S.bar)}`);
  write(
    `${gray(S.bar)}  ${gray(`${S.barStart}${S.connect} `)}${dim(program)}${gray(
      ` ${S.connect.repeat(topRule)}`,
    )}`,
  );
  for (const line of inner) {
    write(`${gray(S.bar)}  ${gray(S.bar)}${line}`);
  }
  write(
    `${gray(S.bar)}  ${gray(S.barEnd)}${gray(S.connect.repeat(contentWidth))}`,
  );
}

export interface Spinner {
  update(message: string): void;
  stop(
    message?: string,
    status?: "success" | "failure" | "warn" | "plain",
  ): void;
}

export function spinner(message: string): Spinner {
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
    const glyph = SPINNER_FRAMES[frame % SPINNER_FRAMES.length]!;
    sink.write(`${gray(S.bar)}  ${glyph} ${current}`);
    painted = true;
    frame += 1;
  };

  if (isTTY) paint();
  else write(`${gray(S.bar)}  ${current}`);

  const timer = isTTY ? setInterval(paint, 90) : undefined;
  timer?.unref?.();

  return {
    update(next: string) {
      current = next;
      if (!isTTY) write(`${gray(S.bar)}  ${next}`);
    },
    stop(
      final?: string,
      status: "success" | "failure" | "warn" | "plain" = "success",
    ) {
      if (timer) clearInterval(timer);
      clear();
      const text = final ?? current;
      const symbol =
        status === "success"
          ? green(S.success)
          : status === "failure"
            ? red(S.failure)
            : status === "warn"
              ? yellow(S.warning)
              : gray(S.info);
      write(`${gray(S.bar)}  ${symbol} ${text}`);
    },
  };
}

export function heading(text: string) {
  write(`${gray(S.bar)}`);
  write(`${gray(S.corner)}${gray(S.connect)} ${bold(text)}`);
}

export function bullet(text: string, symbol = S.arrow) {
  const parts = wrapText(text, columns() - 8);
  write(`${gray(S.bar)}  ${gray(symbol)} ${parts[0] ?? ""}`);
  for (const part of parts.slice(1)) write(`${gray(S.bar)}    ${part}`);
}
