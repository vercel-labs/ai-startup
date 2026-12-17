import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { parseEnv } from "node:util";
import { databaseIssue } from "./database.ts";
import { atomicWrite } from "./progress.ts";
import { type ProjectLink, pullEnv } from "./vercel.ts";

const localKeys = new Set([
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "STRIPE_WEBHOOK_SECRET",
  "APP_DATABASE_URL",
  "APP_DATABASE_URL_UNPOOLED",
]);
const managed =
  /^(?:VERCEL_|NEON_|PG[A-Z]|POSTGRES_|DATABASE_URL(?:_UNPOOLED)?$)/;

// Keep local-only assignments (including quoted multiline values) verbatim.
// Never carry an old provider URL or token across projects.
function assignments(source: string) {
  const entries = new Map<string, string>();
  const assignment =
    /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*("(?:\\.|[^"\\])*"|'[^']*'|`[^`]*`|[^'"\n`][^\n]*|$)[ \t]*(?:#.*)?$/gm;
  for (const match of source.replaceAll("\r\n", "\n").matchAll(assignment)) {
    if (match[1]) entries.set(match[1], match[0]);
  }
  return entries;
}

export function mergeEnv(previous: string, pulled: string) {
  const before = assignments(previous);
  const incoming = assignments(pulled);
  const values = parseEnv(pulled);
  if (
    !incoming.size ||
    Object.keys(values).length !== incoming.size ||
    Object.keys(parseEnv(previous)).some((key) => !before.has(key))
  )
    throw new Error("Invalid environment file");
  for (const [key, line] of before) {
    if (localKeys.has(key) || (!incoming.has(key) && !managed.test(key)))
      incoming.set(key, line);
  }
  // Explicit overrides form a pair. Never mix a local override and a remote direct URL.
  if (
    !before.has("APP_DATABASE_URL") &&
    before.has("APP_DATABASE_URL_UNPOOLED")
  )
    throw new Error("Missing local APP_DATABASE_URL");
  if (
    before.has("APP_DATABASE_URL") &&
    !before.has("APP_DATABASE_URL_UNPOOLED")
  )
    incoming.delete("APP_DATABASE_URL_UNPOOLED");
  return `${[...incoming.values()].join("\n")}\n`;
}

export async function syncDevelopment(cwd: string, link: ProjectLink | null) {
  const path = join(cwd, ".env.local");
  const original = () => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const previous = original();
  const stage = mkdtempSync(join(cwd, ".env.ai-startup-"));
  const target = join(stage, ".env.local");
  try {
    const result = await pullEnv(
      cwd,
      link,
      "development",
      relative(cwd, target),
    );
    if (result.code !== 0 || !existsSync(target)) return;
    const source = readFileSync(target, "utf8");
    const next = mergeEnv(previous, source);
    const values = parseEnv(next);
    const problem = databaseIssue(values);
    if (problem) return;
    if (original() !== previous) return;
    atomicWrite(path, next);
    return Object.keys(parseEnv(source)).length;
  } catch {
    return;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
