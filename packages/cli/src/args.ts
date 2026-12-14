// Argument parsing. Deliberately small and strict: an unknown flag is an
// error, not something to ignore, because silently dropping `--integrations`
// would generate the wrong app.

import { existsSync } from "node:fs";

export interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Map<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set([
  "help",
  "version",
  "yes",
  "dry-run",
  "install",
  "no-install",
  "setup",
  "no-setup",
  "git",
  "no-git",
  "all-features",
  "all-integrations",
  "no-integrations",
  "json",
]);

const VALUE_FLAGS = new Set([
  "name",
  "title",
  "features",
  "integrations",
  "connect-name",
  "package-manager",
  "dir",
]);

/** Value flags that collect: a repeat adds to the list instead of replacing it. */
const LIST_FLAGS = new Set(["features", "integrations"]);

export const COMMANDS = ["create", "setup", "list", "help", "version"] as const;

const ALIASES = new Map([
  ["h", "help"],
  ["v", "version"],
  ["y", "yes"],
  ["n", "name"],
]);

export class ArgError extends Error {}

export function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === "--") {
      positional.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith("-")) {
      positional.push(token);
      continue;
    }
    const raw = token.replace(/^--?/, "");
    const [namePart, inlineValue] = raw.split(/=(.*)/s);
    const name = ALIASES.get(namePart ?? "") ?? namePart ?? "";

    if (VALUE_FLAGS.has(name)) {
      const value = inlineValue ?? argv[++index];
      if (value === undefined) throw new ArgError(`--${name} needs a value.`);
      const previous = flags.get(name);
      flags.set(
        name,
        LIST_FLAGS.has(name) && typeof previous === "string"
          ? `${previous},${value}`
          : value,
      );
      continue;
    }
    if (BOOLEAN_FLAGS.has(name)) {
      if (inlineValue !== undefined) {
        flags.set(name, inlineValue !== "false");
      } else {
        flags.set(name, true);
      }
      continue;
    }
    throw new ArgError(
      `Unknown option "--${name}". Run \`ai-startup --help\` to see what is available.`,
    );
  }

  const known: ReadonlySet<string> = new Set(COMMANDS);
  const first = positional[0];
  if (first && known.has(first)) {
    return { command: positional.shift() ?? "create", positional, flags };
  }
  if (first) {
    const suggestion = mistypedCommand(first);
    if (suggestion) {
      throw new ArgError(
        `Unknown command "${first}". Did you mean \`ai-startup ${suggestion}\`? To create an app in a directory with that name, pass ./${first}.`,
      );
    }
  }
  return { command: "create", positional, flags };
}

/**
 * A bare word close to a command name is far more likely a typo than a
 * directory someone wants an app in, and treating it as a destination turns
 * `ai-startup setpu` into a full generate-and-install. Anything path-shaped,
 * or a directory that already exists, is still a destination.
 */
function mistypedCommand(word: string): string | undefined {
  if (!/^[a-z]+$/i.test(word) || existsSync(word)) return undefined;
  const lower = word.toLowerCase();
  const allowed = Math.min(2, Math.floor(lower.length / 2));
  let best: { command: string; distance: number } | undefined;
  for (const command of COMMANDS) {
    const distance = editDistance(lower, command);
    if (distance <= allowed && (!best || distance < best.distance)) {
      best = { command, distance };
    }
  }
  return best?.command;
}

/** Levenshtein distance, counting an adjacent swap as one edit. */
function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const at = (i: number, j: number) => d[i]?.[j] ?? Number.POSITIVE_INFINITY;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(
        at(i - 1, j) + 1,
        at(i, j - 1) + 1,
        at(i - 1, j - 1) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, at(i - 2, j - 2) + 1);
      }
      const row = d[i];
      if (row) row[j] = value;
    }
  }
  return at(a.length, b.length);
}

export function flagString(args: ParsedArgs, name: string): string | undefined {
  const value = args.flags.get(name);
  return typeof value === "string" ? value : undefined;
}

export function flagBool(args: ParsedArgs, name: string): boolean | undefined {
  if (args.flags.has(`no-${name}`)) return false;
  const value = args.flags.get(name);
  return typeof value === "boolean" ? value : undefined;
}

/** `--features a,b` and `--features a --features b` both work. */
export function flagList(args: ParsedArgs, name: string): string[] | undefined {
  const value = flagString(args, name);
  if (value === undefined) return undefined;
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "" && entry !== "none");
}
