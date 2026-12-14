// Colour and glyph primitives. Everything degrades to plain ASCII text when
// the stream is not a terminal or NO_COLOR is set, because the same functions
// render both the interactive UI and the piped/CI transcript.

const env = process.env;

export const colorEnabled =
  !env.NO_COLOR &&
  env.TERM !== "dumb" &&
  (env.FORCE_COLOR === "1" || Boolean(process.stdout.isTTY));

export const unicodeEnabled =
  process.platform !== "win32" || env.WT_SESSION !== undefined;

function wrap(open: number, close: number) {
  return (text: string) =>
    colorEnabled ? `\u001B[${open}m${text}\u001B[${close}m` : text;
}

export const bold = wrap(1, 22);
export const dim = wrap(2, 22);
export const italic = wrap(3, 23);
export const underline = wrap(4, 24);
export const inverse = wrap(7, 27);
export const red = wrap(31, 39);
export const green = wrap(32, 39);
export const yellow = wrap(33, 39);
export const blue = wrap(34, 39);
export const magenta = wrap(35, 39);
export const cyan = wrap(36, 39);
export const gray = wrap(90, 39);

function glyph(fancy: string, plain: string) {
  return unicodeEnabled ? fancy : plain;
}

export const S = {
  bar: glyph("│", "|"),
  barStart: glyph("┌", "+"),
  barEnd: glyph("└", "+"),
  corner: glyph("├", "+"),
  connect: glyph("─", "-"),
  step: glyph("◆", "*"),
  stepDone: glyph("◇", "o"),
  radioOn: glyph("●", "(*)"),
  radioOff: glyph("○", "( )"),
  checkOn: glyph("◼", "[x]"),
  checkOff: glyph("◻", "[ ]"),
  success: glyph("✔", "OK"),
  failure: glyph("✖", "X"),
  warning: glyph("▲", "!"),
  info: glyph("●", "i"),
  skipped: glyph("─", "-"),
  arrow: glyph("→", "->"),
  pointer: glyph("❯", ">"),
} as const;

export const SPINNER_FRAMES = unicodeEnabled
  ? ["◒", "◐", "◓", "◑"]
  : ["-", "\\", "|", "/"];

/** Visible width, ignoring escape sequences. Good enough for our glyph set. */
export function width(text: string): number {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escapes is the point
  return text.replace(/\u001B\[[0-9;]*m/g, "").length;
}

export function stripAnsi(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escapes is the point
  return text.replace(/\u001B\[[0-9;]*m/g, "");
}

/** Hard-wraps on spaces so long descriptions stay inside the terminal. */
export function wrapText(text: string, columns: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    // Rebuilding from words drops any run of spaces, so a line that already
    // fits is passed through and keeps the indentation its caller gave it.
    if (width(paragraph) <= columns) {
      out.push(paragraph);
      continue;
    }
    let line = "";
    for (const word of paragraph.split(" ")) {
      if (line === "") {
        line = word;
      } else if (width(line) + 1 + width(word) <= columns) {
        line += ` ${word}`;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}
