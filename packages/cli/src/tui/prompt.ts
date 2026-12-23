// A small prompt kit built directly on readline + ANSI. The CLI ships with no
// runtime dependencies so that `npx ai-startup` is a single download, and the
// prompts are the only part that genuinely needed a library.

import { createInterface, emitKeypressEvents } from "node:readline";
import { bold, S, underline, unicodeEnabled, width, wrapText } from "./ansi.ts";
import {
  align,
  type CreateStage,
  inset,
  masthead,
  type ProjectReview,
  pad,
  panelWidth,
  reviewRows,
  surface,
  wrapPlain,
} from "./layout.ts";

import { type Preview, renderPreview } from "./previews.ts";
import {
  type PreviewStep,
  type SetupAction,
  type SetupProgress,
  type SetupReview,
  setupActionRows,
  setupPreviewFrame,
  setupProgressRows,
  setupReviewRows,
} from "./setup.ts";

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
  return panelWidth(io.output.columns);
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
  // Creation replaces each answer with the next step, then reviews them together.
  private readonly stage?: CreateStage;
  private readonly flow?: readonly CreateStage[];

  protected error = "";
  private lastFrame = "";
  private resolveWith!: (value: T) => void;
  private rejectWith!: (error: Error) => void;

  constructor(stage?: CreateStage, flow?: readonly CreateStage[]) {
    this.stage = stage;
    this.flow = flow;
  }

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

      const resize = () => this.paint();
      const cleanup = () => {
        output.off("resize", resize);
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
          this.clear();
          const summary = this.stage ? "" : this.summary();
          if (summary) output.write(`${summary}\n`);
          cleanup();
          this.resolveWith(this.value());
          return;
        }
        this.paint();
      };

      input.on("keypress", onKeypress);
      output.on("resize", resize);
      this.paint();
    });
  }

  private clear() {
    const up = this.lastFrame ? frameHeight(this.lastFrame) : 0;
    const rewind = up ? `\u001B[${up}A` : "";
    io.output.write(`${rewind}\u001B[0J`);
    this.lastFrame = "";
  }

  private paint() {
    const frame = this.render();
    const up = this.lastFrame ? frameHeight(this.lastFrame) : 0;
    const rewind = up ? `\u001B[${up}A` : "";
    io.output.write(`${rewind}\u001B[0J${frame}\n`);
    this.lastFrame = frame;
  }

  protected frame(
    title: string,
    content: string[] | ((available: number) => string[]),
    keys: string,
    badge = "",
  ) {
    const size = columns() - inset;
    const header = this.stage
      ? [masthead(size, this.stage, this.flow), S.connect.repeat(size)]
      : [];
    const heading =
      badge && width(title) + width(badge) + 2 <= size
        ? [align(bold(title), badge, size)]
        : [...wrapPlain(title, size).map(bold), ...(badge ? [badge] : [])];
    const footer = this.error
      ? wrapPlain(`${S.warning}  ${this.error}`, size).map(bold)
      : wrapText(keys, size);
    const fixed = frameHeight(surface([...header, ...heading, ...footer]));
    const available = Math.max(1, (io.output.rows || 24) - fixed - 1);
    const rows = (
      typeof content === "function" ? content(available) : content
    ).slice(0, available);
    const roomy =
      available >= rows.length + 3 &&
      (io.output.rows || 24) >= rows.length + 10;
    const gap = roomy ? [""] : [];
    return surface([
      ...header,
      ...gap,
      ...heading,
      ...gap,
      ...rows,
      ...gap,
      ...footer,
    ]);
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

function keyHints(...pairs: Array<[string, string]>): string {
  return pairs.map(([key, action]) => `${key} ${action}`).join("   ");
}

function answered(message: string, answer: string) {
  return `${S.success} ${message}  ${answer}`;
}

const cursorMark = unicodeEnabled ? "▌" : S.pointer;

function button(label: string, active: boolean) {
  return active ? `${cursorMark} ${underline(label)}  ` : `  ${label}  `;
}

export function binaryChoices(yes: boolean) {
  return [button("Yes", yes), button("No", !yes)].join("  ");
}

function actions(
  message: string,
  choices: string[],
  context: string[] = [],
  toggle?: string,
  compact = false,
) {
  const size = columns() - inset;
  const full = choices.join("  ");
  const buttons =
    width(full) <= size
      ? full
      : choices.map((choice) => choice.trimEnd()).join("  ");
  const hints: Array<[string, string]> = [
    ["← →", "choose"],
    ["Enter", "confirm"],
  ];
  if (toggle) hints.push(["D", toggle]);
  const keys =
    width(keyHints(...hints)) > size
      ? `←→   ${keyHints(...hints.slice(1))}`
      : keyHints(...hints);
  return surface([
    ...context,
    ...(compact && !message
      ? []
      : message
        ? [...wrapPlain(message, size), ""]
        : context.at(-1) === ""
          ? []
          : [""]),
    ...(width(buttons) <= size ? [buttons] : choices),
    ...(compact ? [] : [""]),
    ...wrapText(keys, size),
  ]);
}

/* -------------------------------------------------------------------------- */

interface TextOptions {
  stage?: CreateStage;
  flow?: readonly CreateStage[];
  secret?: boolean;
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
    super(options.stage, options.flow);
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
    const buffer = this.options.secret
      ? "•".repeat(this.buffer.length)
      : this.buffer;
    const room = columns() - inset - 2;
    // A long path or pasted secret scrolls inside the input, keeping the caret visible.
    const start = Math.max(0, this.cursor - room + 1);
    const shown =
      buffer === ""
        ? (this.options.placeholder ?? "").slice(0, room)
        : buffer.slice(start, this.cursor) +
          underline(buffer[this.cursor] ?? " ") +
          buffer.slice(this.cursor + 1, start + room);
    const hint = this.options.hint
      ? wrapPlain(this.options.hint, room).map((line) => `  ${line}`)
      : [];
    return this.frame(
      this.options.message,
      [`${bold(S.pointer)} ${shown}`, ...hint],
      keyHints(["Enter", "continue"]),
    );
  }

  protected override value() {
    return this.buffer;
  }

  protected override summary() {
    return answered(
      this.options.message,
      this.options.secret
        ? this.buffer
          ? "[hidden]"
          : "skipped"
        : this.buffer,
    );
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
  review?: ProjectReview | SetupReview;
  project?: { name: string; status: string[] };
}

class ConfirmPrompt extends Prompt<boolean> {
  private current: boolean;
  private expanded = false;
  private offset = 0;

  private readonly options: ConfirmOptions;

  constructor(options: ConfirmOptions) {
    super();
    this.options = options;
    this.current = options.initialValue ?? true;
  }

  protected override onKey(key: Key, input: string) {
    if (key.name === "return") return true;
    if (
      key.name === "left" ||
      key.name === "right" ||
      key.name === "tab" ||
      (!this.options.review && (key.name === "up" || key.name === "down"))
    ) {
      this.current = !this.current;
      return;
    }
    const char = input?.toLowerCase();
    if (char === "d" && this.options.review) {
      this.expanded = !this.expanded;
      this.offset = 0;
      return;
    }
    if (this.options.review && (key.name === "up" || key.name === "down")) {
      this.offset = Math.max(0, this.offset + (key.name === "up" ? -1 : 1));
      return;
    }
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
    const choices = [button(yes, this.current), button(no, !this.current)];
    const { review, project, message } = this.options;
    const size = columns() - inset;
    if (review) {
      const rows =
        "steps" in review
          ? setupReviewRows(review, size, this.expanded)
          : reviewRows(review, size, this.expanded ? "details" : "summary");
      const toggle = this.expanded ? "summary" : "details";
      const frame = actions("", choices, rows, toggle);
      // Leave one line for the cursor so expanding the review never pushes
      // earlier prompts into scrollback on a short terminal.
      const overflow = frameHeight(frame) + 1 - (io.output.rows || 24);
      if (overflow <= 0) {
        this.offset = 0;
        return frame;
      }
      // Scroll the contents, leaving the masthead and actions in place.
      const header = rows.slice(0, 2);
      const content = rows.slice(rows[2] === "" ? 3 : 2);
      const chrome = actions("", choices, [...header, "↑↓"], toggle, true);
      const visible = Math.max(
        1,
        (io.output.rows || 24) - frameHeight(chrome) - 1,
      );
      this.offset = Math.min(
        this.offset,
        Math.max(0, content.length - visible),
      );
      const end = this.offset + visible;
      const position = `↑↓ ${this.offset + 1}–${Math.min(end, content.length)} / ${content.length}`;
      return actions(
        "",
        choices,
        [...header, ...content.slice(this.offset, end), position],
        toggle,
        true,
      );
    }
    if (project) {
      const status = project.status.map((item) => `${S.success} ${item}`);
      const line = status.join("    ");
      return actions(message, choices, [
        masthead(size),
        S.connect.repeat(size),
        "",
        ...wrapPlain(project.name, size).map(bold),
        ...(width(line) <= size ? [line] : status),
        "",
      ]);
    }
    return actions(message, choices);
  }

  protected override value() {
    return this.current;
  }

  protected override summary() {
    if (this.options.review || this.options.project) return "";
    const label = this.current
      ? (this.options.yesLabel ?? "Yes")
      : (this.options.noLabel ?? "No");
    return answered(this.options.message, label);
  }
}

export function reviewSetup(review: SetupReview, dryRun = false) {
  return confirm({
    message: "Set up Vercel now?",
    review: { ...review, dryRun },
    yesLabel: dryRun ? "Preview" : "Continue",
    noLabel: dryRun ? "Cancel" : "Set up later",
  });
}

export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new ConfirmPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

export interface Choice<V> {
  value: V;
  label: string;
  hint?: string;
  group?: string;
  preview?: Preview;
  /** Rendered but not selectable; used for group headers. */
  separator?: boolean;
  /** Submit this action alongside the current picks. Excluded from select-all. */
  action?: boolean;
  disabled?: string;
}

interface SelectOptions<V> {
  progress?: SetupProgress;
  step?: SetupAction;
  stage?: CreateStage;
  flow?: readonly CreateStage[];
  inline?: boolean;
  message: string;
  options: Array<Choice<V>>;
  initialValue?: V;
  maxVisible?: number;
}

/** Scrolling window over a long option list. */
function windowOf(count: number, cursor: number, size: number) {
  if (count <= size) return { start: 0, end: count };
  const half = Math.floor(size / 2);
  let start = Math.max(0, Math.min(cursor - half, count - size));
  if (start < 0) start = 0;
  return { start, end: start + size };
}

/** Keep the selected row in view even when the description needs several lines. */
function choiceRows<V>(
  options: SelectOptions<V>,
  cursor: number,
  available: number,
  picked?: Set<number>,
) {
  const list = options.options;
  const current = list[cursor];
  const inner = columns() - inset;
  const split = picked && (current?.hint || current?.preview) && inner >= 64;
  const left = split ? 30 : inner;
  const right = split ? inner - left - 4 : inner;
  const hint = current?.preview?.description ?? current?.hint;
  const detail =
    split && current?.preview
      ? renderPreview(current.preview, right, available)
      : hint
        ? wrapPlain(hint, right)
        : [];
  if (split && current && !current.preview) {
    detail.unshift(
      ...wrapPlain(current.group ?? current.label, right).map(bold),
      "",
    );
  }
  // Descriptions are extra context. Leave room for the selection and nearby
  // choices first, particularly when moving to an option with a long hint.
  const reserve = Math.min(5, list.length) + (list.length > 5 ? 1 : 0);
  const detailLimit = split ? available : Math.max(0, available - reserve - 1);
  if (detail.length > detailLimit) {
    detail.length = detailLimit;
    if (detailLimit && !split) {
      const last = detail[detailLimit - 1] ?? "";
      detail[detailLimit - 1] =
        width(last) >= right ? last.slice(0, -1) + "…" : last + "…";
    }
  }
  const space = Math.max(
    1,
    available - (!split && detail.length ? detail.length + 1 : 0),
  );
  const optionRows = (choice: Choice<V>, index: number) => {
    if (choice.separator) return wrapPlain(choice.label, left);
    const active = cursor === index;
    const mark = choice.action
      ? S.arrow
      : picked?.has(index)
        ? S.checkOn
        : S.checkOff;
    const prefix = `${active ? S.pointer : " "} ${picked ? `${mark}  ` : ""}`;
    const label = choice.disabled
      ? `${choice.label} (${choice.disabled})`
      : choice.label;
    return wrapPlain(label, left - width(prefix) - 1).map((line, i) => {
      const lead = i === 0 ? prefix : " ".repeat(width(prefix));
      return lead + (active ? underline(line) : line);
    });
  };
  const drawWindow = (size: number) => {
    const { start, end } = windowOf(list.length, cursor, size);
    const rows = list
      .slice(start, end)
      .flatMap((choice, offset) => optionRows(choice, start + offset));
    if (size < list.length && space > 1)
      rows.push(`${start + 1}–${end} of ${list.length}`);
    return rows;
  };
  let visible = Math.max(
    1,
    Math.min(list.length, options.maxVisible ?? 12, space),
  );
  let rows = drawWindow(visible);
  while (rows.length > space && visible > 1) rows = drawWindow(--visible);
  rows = rows.slice(0, space);
  if (split) {
    return Array.from(
      { length: Math.max(rows.length, detail.length) },
      (_, i) => `${pad(rows[i] ?? "", left)}    ${detail[i] ?? ""}`,
    );
  }
  return detail.length ? [...rows, "", ...detail] : rows;
}

class SelectPrompt<V> extends Prompt<V> {
  private cursor = 0;
  private offset = 0;
  private scrollable = false;
  private expanded = false;

  private readonly options: SelectOptions<V>;

  constructor(options: SelectOptions<V>) {
    super(options.stage, options.flow);
    this.options = options;
    const initial = options.options.findIndex(
      (choice) =>
        !choice.separator &&
        !choice.disabled &&
        choice.value === options.initialValue,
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
    if (this.options.step?.collapseCommands && key.name === "d") {
      this.expanded = !this.expanded;
      this.offset = 0;
      return;
    }
    if (this.scrollable && (key.name === "up" || key.name === "down")) {
      this.offset = Math.max(0, this.offset + (key.name === "up" ? -1 : 1));
      return;
    }
    if (key.name === "return") {
      const choice = this.options.options[this.cursor];
      if (!choice || choice.separator || choice.disabled) return;
      return true;
    }
    if (
      key.name === "up" ||
      key.name === "k" ||
      (this.options.inline && key.name === "left")
    ) {
      this.cursor = this.nextSelectable(this.cursor, -1);
      return;
    }
    if (
      key.name === "down" ||
      key.name === "j" ||
      (this.options.inline && key.name === "right")
    ) {
      this.cursor = this.nextSelectable(this.cursor, 1);
    }
  }

  protected override render() {
    if (this.options.inline) {
      const buttons = this.options.options.map((choice, i) =>
        button(choice.label, i === this.cursor),
      );
      const { message, progress, step } = this.options;
      if (step) {
        const size = columns() - inset;
        const rows = setupActionRows(step, size, this.expanded);
        const toggle = step.collapseCommands
          ? this.expanded
            ? "summary"
            : typeof step.command === "string"
              ? "command"
              : "commands"
          : undefined;
        const draw = (content: string[]) =>
          actions(message, buttons, content, toggle);
        const height = io.output.rows || 24;
        const available = height - frameHeight(draw([""])) - 1;
        const summary =
          progress && !step.deployProject
            ? setupProgressRows(progress, size, available - rows.length - 1)
            : [];
        this.scrollable = rows.length > available;
        if (!this.scrollable) {
          this.offset = 0;
          return draw([
            ...summary,
            ...(summary.length ? [""] : []),
            ...rows,
            "",
          ]);
        }
        const visible = Math.max(1, available - 1);
        this.offset = Math.min(this.offset, rows.length - visible);
        const end = this.offset + visible;
        const position = `↑↓ ${this.offset + 1}–${end} / ${rows.length}`;
        return draw([...rows.slice(this.offset, end), position, ""]);
      }
      if (width(buttons.join("  ")) <= columns() - 2)
        return actions(message, buttons);
    }
    return this.frame(
      this.options.message,
      (available) => choiceRows(this.options, this.cursor, available),
      keyHints(["↑↓", "move"], ["Enter", "select"]),
    );
  }

  protected override value() {
    const choice = this.options.options[this.cursor];
    if (!choice) throw new Error("No option selected.");
    return choice.value;
  }

  protected override summary() {
    if (this.options.inline) return "";
    const choice = this.options.options[this.cursor];
    return choice ? answered(this.options.message, choice.label) : "";
  }
}

export function select<V>(options: SelectOptions<V>): Promise<V> {
  return new SelectPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

interface MultiselectOptions<V> {
  searchable?: boolean;
  stage?: CreateStage;
  flow?: readonly CreateStage[];
  message: string;
  options: Array<Choice<V>>;
  initialValues?: V[];
  /** Esc returns this value alongside the picks when the search is empty. */
  backValue?: V;
  /** Submitting an empty selection is an error when true. */
  required?: boolean;
  maxVisible?: number;
}

class MultiselectPrompt<V> extends Prompt<V[]> {
  private cursor = 0;
  private query = "";
  private back = false;
  private visible: Choice<V>[];
  private readonly picked: Set<number>;

  private readonly options: MultiselectOptions<V>;

  constructor(options: MultiselectOptions<V>) {
    super(options.stage, options.flow);
    this.options = options;
    this.visible = options.options;
    this.picked = new Set(
      options.options.flatMap((choice, index) =>
        !choice.separator &&
        !choice.disabled &&
        !choice.action &&
        options.initialValues?.includes(choice.value)
          ? [index]
          : [],
      ),
    );
    this.cursor = this.nextSelectable(-1, 1);
  }

  private nextSelectable(from: number, step: number): number {
    const list = this.visible;
    for (let i = 1; i <= list.length; i += 1) {
      const index = (from + step * i + list.length * i) % list.length;
      const choice = list[index];
      if (choice && !choice.separator && !choice.disabled) return index;
    }
    return 0;
  }

  protected override onKey(key: Key, input: string) {
    if (
      key.name === "escape" &&
      !this.query &&
      this.options.backValue !== undefined
    ) {
      this.back = true;
      return true;
    }
    const choice = this.visible[this.cursor];
    const index = choice ? this.options.options.indexOf(choice) : -1;
    if (choice?.action && (key.name === "return" || input === " ")) {
      this.picked.add(index);
      return true;
    }
    if (key.name === "return") {
      if (this.options.required && this.picked.size === 0) {
        throw new Error("Pick at least one option with Space.");
      }
      return true;
    }
    if (input === " ") {
      if (!choice || choice.disabled || choice.separator) return;
      if (this.picked.has(index)) this.picked.delete(index);
      else this.picked.add(index);
      return;
    }
    if (
      this.options.searchable &&
      !key.ctrl &&
      (!key.meta || key.name === "escape") &&
      (key.name === "backspace" ||
        key.name === "escape" ||
        /^[a-z0-9_/-]$/i.test(input ?? ""))
    ) {
      this.query =
        key.name === "escape"
          ? ""
          : key.name === "backspace"
            ? this.query.slice(0, -1)
            : (this.query + input).slice(0, 48);
      this.visible = this.options.options.filter((row) =>
        [row.label, row.group, row.value, row.hint]
          .join(" ")
          .toLowerCase()
          .includes(this.query.toLowerCase()),
      );
      this.cursor = this.nextSelectable(-1, 1);
      return;
    }
    if (key.name === "up" || key.name === "k") {
      this.cursor = this.nextSelectable(this.cursor, -1);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      this.cursor = this.nextSelectable(this.cursor, 1);
      return;
    }
    if (input === "a" || input === "A") {
      const selectable = this.options.options.flatMap((choice, index) =>
        choice.separator || choice.disabled || choice.action ? [] : [index],
      );
      const all = selectable.every((index) => this.picked.has(index));
      this.picked.clear();
      if (!all) for (const index of selectable) this.picked.add(index);
    }
  }

  protected override render() {
    const count = this.options.options.filter(
      (choice) => !choice.separator && !choice.disabled && !choice.action,
    ).length;
    const small = columns() < 54;
    const picked = new Set(
      this.visible.flatMap((choice, i) =>
        this.picked.has(this.options.options.indexOf(choice)) ? [i] : [],
      ),
    );
    const size = columns() - inset;
    const search = this.options.searchable
      ? [`Search  ${(this.query || "Type to filter").slice(-(size - 8))}`]
      : [];
    const action = this.visible[this.cursor]?.action;
    return this.frame(
      this.options.message,
      (available) => {
        const prefix =
          available < 2
            ? []
            : search.length && available >= 5
              ? [...search, ""]
              : search;
        return [
          ...prefix,
          ...(this.visible.length
            ? choiceRows(
                { ...this.options, options: this.visible },
                this.cursor,
                Math.max(1, available - prefix.length),
                picked,
              )
            : wrapPlain("No matches. Press Esc to clear.", size)),
        ];
      },
      action
        ? keyHints(["↑↓", "move"], ["Enter", "open"])
        : this.options.searchable
          ? keyHints(
              ["↑↓", "move"],
              ["Space", "toggle"],
              [
                "Esc",
                this.query || this.options.backValue === undefined
                  ? "clear"
                  : "back",
              ],
              ["Enter", "done"],
            )
          : small
            ? `↑↓   ${keyHints(["Space", "toggle"], ["Enter", "next"])}`
            : keyHints(
                ["↑↓", "move"],
                ["Space", "toggle"],
                ["A", "all/none"],
                ["Enter", "next"],
              ),
      count === 0
        ? ""
        : small
          ? `${this.picked.size}/${count}`
          : `${this.picked.size} of ${count} selected`,
    );
  }

  private selections() {
    return this.options.options.filter((_, index) => this.picked.has(index));
  }

  protected override value() {
    return [
      ...this.selections().map((choice) => choice.value),
      ...(this.back && this.options.backValue !== undefined
        ? [this.options.backValue]
        : []),
    ];
  }

  protected override summary() {
    const labels = this.selections().map((choice) => choice.label);
    const shown = labels.length === 0 ? "none" : labels.join(", ");
    return answered(this.options.message, shown);
  }
}

export function multiselect<V>(options: MultiselectOptions<V>): Promise<V[]> {
  return new MultiselectPrompt(options).run();
}

/* -------------------------------------------------------------------------- */

// This prompt navigates an already prepared plan. It has no execution action.
class SetupPreviewPrompt extends Prompt<void> {
  private index = 0;
  private offset = 0;
  private expanded: boolean;
  private readonly project: string;
  private readonly steps: PreviewStep[];
  private readonly verbose: boolean;

  constructor(project: string, steps: PreviewStep[], verbose: boolean) {
    super();
    this.project = project;
    this.steps = steps;
    this.verbose = verbose;
    this.expanded = verbose;
  }

  protected override onKey(key: Key) {
    if (key.name === "escape" || key.name === "q") return true;
    if (key.name === "up" || key.name === "down") {
      this.offset += key.name === "up" ? -1 : 1;
    } else if (key.name === "d" && this.steps[this.index]?.command) {
      this.expanded = !this.expanded;
      this.offset = 0;
    } else if (
      key.name === "left" ||
      key.name === "right" ||
      key.name === "return"
    ) {
      const next = this.index + (key.name === "left" ? -1 : 1);
      if (next === this.steps.length && key.name === "return") return true;
      if (next < 0 || next >= this.steps.length) return;
      this.index = next;
      this.offset = 0;
      this.expanded = this.verbose;
    }
  }

  protected override render() {
    const frame = setupPreviewFrame(
      this.project,
      this.steps,
      this.index,
      this.expanded,
      this.offset,
      columns() - inset,
      io.output.rows || 24,
    );
    this.offset = frame.offset;
    return surface(frame.lines);
  }

  protected override value() {}
  protected override summary() {
    return "";
  }
}

export async function previewSetup(
  project: string,
  steps: PreviewStep[],
  verbose = false,
) {
  if (steps.length) await new SetupPreviewPrompt(project, steps, verbose).run();
}

export type StepAction = "run" | "skip" | "quit";

/** The recurring "do this now?" question in the setup walkthrough. */
export async function stepAction(options: {
  progress?: SetupProgress;
  step?: SetupAction;
  message: string;
  canSkip: boolean;
  /** The command is shown and not executed. */
  dryRun?: boolean;
}): Promise<StepAction> {
  const choices: Array<Choice<StepAction>> = [
    {
      value: "run",
      label: options.dryRun
        ? "Next"
        : options.step?.deployProject
          ? "Deploy"
          : "Run",
    },
  ];
  if (options.canSkip) {
    choices.push({
      value: "skip",
      label: "Skip",
    });
  }
  choices.push({
    value: "quit",
    label: "Stop here",
  });
  return select({
    message: options.dryRun
      ? "Dry run"
      : options.step?.deployProject
        ? ""
        : options.message,
    progress: options.progress,
    step: options.step,
    options: choices,
    inline: true,
  });
}
