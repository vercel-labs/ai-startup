// A small prompt kit built directly on readline + ANSI. The CLI ships with no
// runtime dependencies so that `npx ai-startup` is a single download, and the
// prompts are the only part that genuinely needed a library.

import { createInterface, emitKeypressEvents } from "node:readline";
import {
  bold,
  cyan,
  dim,
  gray,
  green,
  red,
  S,
  width,
  wrapText,
  yellow,
} from "./ansi.ts";

export class PromptCancelledError extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "PromptCancelledError";
  }
}

/** A prompt was reached with no terminal to draw it on. */
export class NonInteractiveError extends Error {
  constructor() {
    super(
      "This step needs an interactive terminal. Pass the equivalent flag, or run with --yes to accept defaults.",
    );
    this.name = "NonInteractiveError";
  }
}

/**
 * The terminal the prompts read and draw on. Held in one place so tests can
 * substitute a pair of in-memory streams; a prompt needs a TTY, and spawning
 * one per assertion is slower and flakier than driving it directly.
 */
export interface PromptStreams {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
}

let io: PromptStreams = { input: process.stdin, output: process.stdout };

export function setPromptStreams(streams: PromptStreams): PromptStreams {
  const previous = io;
  io = streams;
  return previous;
}

export function isInteractive(): boolean {
  return Boolean(io.input.isTTY && io.output.isTTY);
}

function columns(): number {
  return Math.max(40, Math.min(io.output.columns || 80, 100));
}

interface Key {
  name?: string;
  sequence?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
}

/**
 * Owns the render loop: clears exactly what it drew last time, so a prompt can
 * repaint without scrolling the scrollback away.
 */
abstract class Prompt<T> {
  protected done = false;
  protected error = "";
  private lastLineCount = 0;
  private resolveWith!: (value: T) => void;
  private rejectWith!: (error: Error) => void;

  protected abstract render(): string;
  /** Return `true` to submit. */
  protected abstract onKey(key: Key, input: string): boolean | undefined;
  protected abstract value(): T;
  /** One-line summary left on screen after submission. */
  protected abstract summary(): string;

  run(): Promise<T> {
    if (!isInteractive()) {
      return Promise.reject(new NonInteractiveError());
    }
    return new Promise<T>((resolve, reject) => {
      this.resolveWith = resolve;
      this.rejectWith = reject;

      const { input, output } = io;
      const rl = createInterface({ input, escapeCodeTimeout: 50 });
      emitKeypressEvents(input, rl);
      const wasRaw = input.isRaw ?? false;
      input.setRawMode(true);
      output.write("\u001B[?25l");

      const cleanup = () => {
        input.off("keypress", onKeypress);
        input.setRawMode(wasRaw);
        rl.close();
        output.write("\u001B[?25h");
      };

      const onKeypress = (input: string, key: Key = {}) => {
        if (key.ctrl && (key.name === "c" || key.name === "d")) {
          this.clear();
          cleanup();
          this.rejectWith(new PromptCancelledError());
          return;
        }
        this.error = "";
        let submit = false;
        try {
          submit = this.onKey(key, input) === true;
        } catch (cause) {
          this.error = cause instanceof Error ? cause.message : String(cause);
        }
        if (submit) {
          this.done = true;
          this.clear();
          output.write(`${this.summary()}\n`);
          cleanup();
          this.resolveWith(this.value());
          return;
        }
        this.paint();
      };

      input.on("keypress", onKeypress);
      this.paint();
    });
  }

  private clear() {
    if (this.lastLineCount > 0) {
      io.output.write(`\u001B[${this.lastLineCount}A`);
    }
    io.output.write("\u001B[0J");
    this.lastLineCount = 0;
  }

  private paint() {
    const frame = this.render();
    this.clear();
    io.output.write(`${frame}\n`);
    this.lastLineCount = frameHeight(frame);
  }

  // The question is drawn in weight, not colour: only the error state earns a
  // hue, so a red marker on this screen always means something is wrong.
  protected head(message: string): string {
    const marker = this.error ? red(S.step) : S.step;
    return `${gray(S.bar)}\n${marker}  ${bold(message)}`;
  }

  /** `hint` arrives already styled, because the keys in it are not dim. */
  protected foot(hint: string): string {
    if (this.error) return `${gray(S.barEnd)}  ${red(this.error)}`;
    return `${gray(S.barEnd)}  ${hint}`;
  }
}

/**
 * Rows a frame occupies on screen, which is not its line count: the terminal
 * wraps anything wider than the window, and a repaint that clears fewer rows
 * than it drew leaves the overflow behind as a stray block of text. The real
 * window width is used rather than the clamped one the prompts lay out
 * against, because wrapping is the terminal's decision, not ours.
 */
function frameHeight(frame: string): number {
  const window = io.output.columns || 80;
  let rows = 0;
  for (const line of frame.split("\n")) {
    rows += Math.max(1, Math.ceil(width(line) / window));
  }
  return rows;
}

/** Cuts to `max` columns on a plain string, marking that something was cut. */
function truncate(text: string, max: number): string {
  if (width(text) <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * The legend under a prompt. The key keeps the terminal's full contrast and
 * what it does is dim beside it, so "Space" and "Enter" are readable as keys
 * at a glance instead of as words in a dim sentence.
 */
function keyHints(...pairs: Array<[string, string]>): string {
  return pairs
    .map(([key, action]) => `${key} ${dim(action)}`)
    .join(gray("  ·  "));
}

/* -------------------------------------------------------------------------- */

interface TextOptions {
  message: string;
  placeholder?: string;
  initialValue?: string;
  hint?: string;
  /** Return an error string to reject, or undefined to accept. */
  validate?: (value: string) => string | undefined;
}

class TextPrompt extends Prompt<string> {
  private buffer: string;
  private cursor: number;

  private readonly options: TextOptions;

  constructor(options: TextOptions) {
    super();
    this.options = options;
    this.buffer = options.initialValue ?? "";
    this.cursor = this.buffer.length;
  }

  protected override onKey(key: Key, input: string) {
    switch (key.name) {
      case "return":
        if (this.buffer === "" && this.options.placeholder) {
          this.buffer = this.options.placeholder;
        }
        {
          const problem = this.options.validate?.(this.buffer);
          if (problem) throw new Error(problem);
        }
        return true;
      case "backspace":
        if (this.cursor > 0) {
          this.buffer =
            this.buffer.slice(0, this.cursor - 1) +
            this.buffer.slice(this.cursor);
          this.cursor -= 1;
        }
        return;
      case "delete":
        this.buffer =
          this.buffer.slice(0, this.cursor) +
          this.buffer.slice(this.cursor + 1);
        return;
      case "left":
        this.cursor = Math.max(0, this.cursor - 1);
        return;
      case "right":
        this.cursor = Math.min(this.buffer.length, this.cursor + 1);
        return;
      case "home":
        this.cursor = 0;
        return;
      case "end":
        this.cursor = this.buffer.length;
        return;
      default:
        break;
    }
    if (key.ctrl || key.meta) return;
    // Raw mode is where control characters actually arrive, and this is the
    // check that keeps them out of the buffer.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point of it
    if (input && !/[\u0000-\u001F\u007F]/.test(input)) {
      this.buffer =
        this.buffer.slice(0, this.cursor) +
        input +
        this.buffer.slice(this.cursor);
      this.cursor += input.length;
    }
  }

  protected override render() {
    const shown =
      this.buffer === ""
        ? dim(this.options.placeholder ?? "")
        : this.buffer.slice(0, this.cursor) +
          (this.cursor < this.buffer.length
            ? `\u001B[7m${this.buffer[this.cursor]}\u001B[27m${this.buffer.slice(this.cursor + 1)}`
            : "\u001B[7m \u001B[27m");
    const hint = this.options.hint
      ? `${dim(this.options.hint)}${gray("  ·  ")}`
      : "";
    return [
      this.head(this.options.message),
      `${gray(S.bar)}  ${shown}`,
      this.foot(`${hint}${keyHints(["Enter", "next"])}`),
    ].join("\n");
  }

  protected override value() {
    return this.buffer;
  }

  protected override summary() {
    return `${gray(S.bar)}\n${gray(S.stepDone)}  ${this.options.message} ${dim(this.buffer)}`;
  }
}

export function text(options: TextOptions): Promise<string> {
  return new TextPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

interface ConfirmOptions {
  message: string;
  initialValue?: boolean;
  yesLabel?: string;
  noLabel?: string;
}

class ConfirmPrompt extends Prompt<boolean> {
  private current: boolean;

  private readonly options: ConfirmOptions;

  constructor(options: ConfirmOptions) {
    super();
    this.options = options;
    this.current = options.initialValue ?? true;
  }

  protected override onKey(key: Key, input: string) {
    if (key.name === "return") return true;
    if (key.name === "left" || key.name === "right" || key.name === "tab") {
      this.current = !this.current;
      return;
    }
    const char = input?.toLowerCase();
    if (char === "y") {
      this.current = true;
      return true;
    }
    if (char === "n") {
      this.current = false;
      return true;
    }
  }

  protected override render() {
    const yes = this.options.yesLabel ?? "Yes";
    const no = this.options.noLabel ?? "No";
    const option = (label: string, active: boolean) =>
      active ? `${S.radioOn} ${label}` : dim(`${S.radioOff} ${label}`);
    return [
      this.head(this.options.message),
      `${gray(S.bar)}  ${option(yes, this.current)}  ${option(no, !this.current)}`,
      this.foot(
        keyHints(["← →", "change"], ["y / n", "answer"], ["Enter", "confirm"]),
      ),
    ].join("\n");
  }

  protected override value() {
    return this.current;
  }

  protected override summary() {
    const label = this.current
      ? (this.options.yesLabel ?? "Yes")
      : (this.options.noLabel ?? "No");
    return `${gray(S.bar)}\n${gray(S.stepDone)}  ${this.options.message} ${dim(label)}`;
  }
}

export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new ConfirmPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

export interface Choice<V> {
  value: V;
  label: string;
  hint?: string;
  /** Rendered but not selectable; used for group headers. */
  separator?: boolean;
  disabled?: string;
}

interface SelectOptions<V> {
  message: string;
  options: Array<Choice<V>>;
  initialValue?: V;
  maxVisible?: number;
}

/** Columns an option row spends before its label, rail and marker included. */
function rowIndent(marker: string): number {
  return width(S.bar) + width(S.pointer) + width(marker) + 3;
}

/** A group label, with air above it so the list reads as sections. */
function groupHeading(label: string, first: boolean): string {
  const heading = `${gray(S.bar)}  ${dim(label)}`;
  return first ? heading : `${gray(S.bar)}\n${heading}`;
}

/** Scrolling window over a long option list. */
function windowOf(count: number, cursor: number, size: number) {
  if (count <= size) return { start: 0, end: count };
  const half = Math.floor(size / 2);
  let start = Math.max(0, Math.min(cursor - half, count - size));
  if (start < 0) start = 0;
  return { start, end: start + size };
}

class SelectPrompt<V> extends Prompt<V> {
  private cursor = 0;

  private readonly options: SelectOptions<V>;

  constructor(options: SelectOptions<V>) {
    super();
    this.options = options;
    const initial = options.options.findIndex(
      (choice) => !choice.separator && choice.value === options.initialValue,
    );
    this.cursor = initial >= 0 ? initial : this.nextSelectable(-1, 1);
  }

  private nextSelectable(from: number, step: number): number {
    const list = this.options.options;
    for (let i = 1; i <= list.length; i += 1) {
      const index = (from + step * i + list.length * i) % list.length;
      const choice = list[index];
      if (choice && !choice.separator && !choice.disabled) return index;
    }
    return 0;
  }

  protected override onKey(key: Key) {
    if (key.name === "return") {
      const choice = this.options.options[this.cursor];
      if (!choice || choice.separator || choice.disabled) return;
      return true;
    }
    if (key.name === "up" || key.name === "k") {
      this.cursor = this.nextSelectable(this.cursor, -1);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      this.cursor = this.nextSelectable(this.cursor, 1);
    }
  }

  protected override render() {
    const size = this.options.maxVisible ?? 12;
    const { start, end } = windowOf(
      this.options.options.length,
      this.cursor,
      size,
    );
    const lines = this.options.options
      .slice(start, end)
      .map((choice, offset) => {
        const index = start + offset;
        if (choice.separator)
          return groupHeading(choice.label, index === start);
        const active = index === this.cursor;
        const marker = active ? S.radioOn : dim(S.radioOff);
        const label = choice.disabled
          ? dim(`${choice.label} (${choice.disabled})`)
          : active
            ? bold(choice.label)
            : dim(choice.label);
        // Kept on one row: a hint that wrapped would continue past the rail,
        // under the next option, and read as if it belonged to that one.
        const room =
          columns() -
          rowIndent(S.radioOn) -
          width(choice.label) -
          (choice.disabled ? width(choice.disabled) + 3 : 0) -
          2;
        const hint =
          choice.hint && active && room > 12
            ? `  ${dim(truncate(choice.hint, room))}`
            : "";
        const pointer = active ? S.pointer : " ";
        return `${gray(S.bar)} ${pointer} ${marker} ${label}${hint}`;
      });
    if (end < this.options.options.length) {
      lines.push(
        `${gray(S.bar)}  ${dim(`… ${this.options.options.length - end} more`)}`,
      );
    }
    return [
      this.head(this.options.message),
      ...lines,
      gray(S.bar),
      this.foot(keyHints(["↑ ↓", "move"], ["Enter", "select"])),
    ].join("\n");
  }

  protected override value() {
    return this.options.options[this.cursor]!.value;
  }

  protected override summary() {
    const choice = this.options.options[this.cursor]!;
    return `${gray(S.bar)}\n${gray(S.stepDone)}  ${this.options.message} ${dim(choice.label)}`;
  }
}

export function select<V>(options: SelectOptions<V>): Promise<V> {
  return new SelectPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

interface MultiselectOptions<V> {
  message: string;
  options: Array<Choice<V>>;
  initialValues?: V[];
  /** Submitting an empty selection is an error when true. */
  required?: boolean;
  maxVisible?: number;
}

class MultiselectPrompt<V> extends Prompt<V[]> {
  private cursor = 0;
  private readonly picked: Set<number>;

  private readonly options: MultiselectOptions<V>;

  constructor(options: MultiselectOptions<V>) {
    super();
    this.options = options;
    this.picked = new Set(
      options.options.flatMap((choice, index) =>
        !choice.separator &&
        !choice.disabled &&
        options.initialValues?.includes(choice.value)
          ? [index]
          : [],
      ),
    );
    this.cursor = this.nextSelectable(-1, 1);
  }

  private nextSelectable(from: number, step: number): number {
    const list = this.options.options;
    for (let i = 1; i <= list.length; i += 1) {
      const index = (from + step * i + list.length * i) % list.length;
      const choice = list[index];
      if (choice && !choice.separator && !choice.disabled) return index;
    }
    return 0;
  }

  protected override onKey(key: Key, input: string) {
    if (key.name === "return") {
      if (this.options.required && this.picked.size === 0) {
        throw new Error("Pick at least one, or press Escape to go back.");
      }
      return true;
    }
    if (key.name === "up" || key.name === "k") {
      this.cursor = this.nextSelectable(this.cursor, -1);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      this.cursor = this.nextSelectable(this.cursor, 1);
      return;
    }
    if (input === " ") {
      if (this.picked.has(this.cursor)) this.picked.delete(this.cursor);
      else this.picked.add(this.cursor);
      return;
    }
    if (input === "a") {
      const selectable = this.options.options.flatMap((choice, index) =>
        choice.separator || choice.disabled ? [] : [index],
      );
      const all = selectable.every((index) => this.picked.has(index));
      this.picked.clear();
      if (!all) for (const index of selectable) this.picked.add(index);
    }
  }

  protected override render() {
    const size = this.options.maxVisible ?? 14;
    const { start, end } = windowOf(
      this.options.options.length,
      this.cursor,
      size,
    );
    const lines = this.options.options
      .slice(start, end)
      .map((choice, offset) => {
        const index = start + offset;
        if (choice.separator)
          return groupHeading(choice.label, index === start);
        const active = index === this.cursor;
        const on = this.picked.has(index);
        const box = choice.disabled
          ? dim(S.checkOff)
          : on
            ? bold(S.checkOn)
            : dim(S.checkOff);
        const label = choice.disabled
          ? dim(`${choice.label} (${choice.disabled})`)
          : active
            ? bold(choice.label)
            : on
              ? choice.label
              : dim(choice.label);
        const pointer = active ? S.pointer : " ";
        return `${gray(S.bar)} ${pointer} ${box} ${label}`;
      });
    if (end < this.options.options.length) {
      lines.push(
        `${gray(S.bar)}  ${dim(`… ${this.options.options.length - end} more`)}`,
      );
    }
    // A multiselect arrives with things already ticked, so the count says what
    // pressing Enter right now would accept.
    const selectable = this.options.options.filter(
      (choice) => !choice.separator && !choice.disabled,
    ).length;
    // What an option is takes a sentence here, which is too much to sit beside
    // the label. It gets its own place under the list instead, where it can be
    // read in full and where moving the cursor does not shift the options.
    const describing = this.options.options[this.cursor]?.hint;
    const description = describing
      ? wrapText(describing, columns() - 6).map(
          (part) => `${gray(S.bar)}  ${dim(part)}`,
        )
      : [];
    return [
      `${this.head(this.options.message)}  ${dim(`${this.picked.size} of ${selectable} selected`)}`,
      ...lines,
      gray(S.bar),
      ...description,
      this.foot(
        keyHints(
          ["Space", "select"],
          ["Enter", "next"],
          ["↑ ↓", "move"],
          ["a", "all"],
        ),
      ),
    ].join("\n");
  }

  protected override value() {
    return [...this.picked]
      .sort((a, b) => a - b)
      .map((index) => this.options.options[index]!.value);
  }

  protected override summary() {
    const labels = [...this.picked]
      .sort((a, b) => a - b)
      .map((index) => this.options.options[index]!.label);
    const shown = labels.length === 0 ? "none" : labels.join(", ");
    const wrapped = wrapText(shown, columns() - 6);
    const head = `${gray(S.bar)}\n${gray(S.stepDone)}  ${this.options.message}`;
    return [
      head,
      ...wrapped.map((line) => `${gray(S.bar)}  ${dim(line)}`),
    ].join("\n");
  }
}

export function multiselect<V>(options: MultiselectOptions<V>): Promise<V[]> {
  return new MultiselectPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

export type StepAction = "run" | "skip" | "quit";

/** The recurring "do this now?" question in the setup walkthrough. */
export async function stepAction(options: {
  message: string;
  canSkip: boolean;
  /** The command is shown and not executed. */
  dryRun?: boolean;
}): Promise<StepAction> {
  const choices: Array<Choice<StepAction>> = [
    {
      value: "run",
      label: "Run it",
      hint: options.dryRun
        ? "nothing runs; continues to the next step"
        : "executes the command shown above",
    },
  ];
  if (options.canSkip) {
    choices.push({
      value: "skip",
      label: "Skip",
      hint: "leaves this for you to do later",
    });
  }
  choices.push({
    value: "quit",
    label: "Stop here",
    hint: "writes the rest to SETUP.md and exits",
  });
  return select({ message: options.message, options: choices });
}

export const promptSymbols = { S, bold, cyan, dim, gray, green, red, yellow };
