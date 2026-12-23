import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { validateDatabaseSettings } from "./database.ts";
import { transientReadFailure } from "./process.ts";
import { atomicWrite } from "./progress.ts";
import { type ProjectLink, pullEnv, readProjectLink } from "./vercel.ts";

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

class EnvironmentError extends Error {}

export function mergeEnv(previous: string, pulled: string) {
  const before = assignments(previous);
  const incoming = assignments(pulled);
  const values = parseEnv(pulled);
  if (
    !incoming.size ||
    Object.keys(values).length !== incoming.size ||
    Object.keys(parseEnv(previous)).some((key) => !before.has(key))
  )
    throw new EnvironmentError(
      "Could not parse the local or pulled environment file",
    );
  for (const [key, line] of before) {
    if (localKeys.has(key) || (!incoming.has(key) && !managed.test(key)))
      incoming.set(key, line);
  }
  // Explicit overrides form a pair. Never mix a local override and a remote direct URL.
  if (
    !before.has("APP_DATABASE_URL") &&
    before.has("APP_DATABASE_URL_UNPOOLED")
  )
    throw new EnvironmentError("Missing local APP_DATABASE_URL");
  if (
    before.has("APP_DATABASE_URL") &&
    !before.has("APP_DATABASE_URL_UNPOOLED")
  )
    incoming.delete("APP_DATABASE_URL_UNPOOLED");
  return `${[...incoming.values()].join("\n")}\n`;
}

type PullFailure = { issue: string; retryable?: boolean };

async function stagedPull(
  cwd: string,
  link: ProjectLink | null,
  previous: string,
  timeoutMs: number,
): Promise<{ next: string; count: number } | PullFailure> {
  const stage = mkdtempSync(join(cwd, ".env.ai-startup-"));
  const target = join(stage, ".env.local");
  try {
    const result = await pullEnv(
      cwd,
      link,
      "development",
      relative(cwd, target),
      timeoutMs,
    );
    if (result.cancelled) return { issue: "Vercel environment pull cancelled" };
    if (result.missing) return { issue: "Could not start the Vercel CLI" };
    if (result.code !== 0)
      return {
        issue:
          result.code === 124
            ? "Vercel environment pull timed out"
            : `vercel env pull failed (exit ${result.code})`,
        retryable: transientReadFailure(result),
      };
    if (!existsSync(target))
      return { issue: "Vercel returned no Development file", retryable: true };
    const source = readFileSync(target, "utf8");
    if (source.split("\n").every((line) => /^\s*(#|$)/.test(line)))
      return {
        issue: "Vercel returned an empty Development file",
        retryable: true,
      };
    const next = mergeEnv(previous, source);
    const problem = validateDatabaseSettings(parseEnv(next));
    if (problem) return problem;
    return { next, count: Object.keys(parseEnv(source)).length };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function syncDevelopment(
  cwd: string,
  link: ProjectLink | null,
  onRetry?: (seconds: number) => void,
): Promise<{ count: number } | { issue: string }> {
  const path = join(cwd, ".env.local");
  const original = () =>
    existsSync(path) ? readFileSync(path, "utf8") : undefined;
  const deadline = Date.now() + 120_000;
  try {
    const previous = original();
    const changed = () => {
      if (original() !== previous) return ".env.local changed during the pull";
      const current = readProjectLink(cwd);
      if (
        current?.orgId !== link?.orgId ||
        current?.projectId !== link?.projectId
      )
        return "Vercel project link changed during the pull";
    };

    // Marketplace can list a key before its value is available to env pull.
    // Retry only the staged read, always merging with the original local file.
    for (let attempt = 0; ; attempt++) {
      const conflict = changed();
      if (conflict) return { issue: conflict };
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { issue: "Vercel environment pull timed out" };
      const result = await stagedPull(cwd, link, previous ?? "", remaining);
      const edit = changed();
      if (edit) return { issue: edit };
      if ("next" in result) {
        atomicWrite(path, result.next);
        return { count: result.count };
      }
      const wait = 1000 * 2 ** attempt;
      if (!result.retryable || attempt === 3 || Date.now() + wait >= deadline)
        return { issue: result.issue };
      onRetry?.(wait / 1000);
      await delay(wait);
    }
  } catch (error) {
    // Only expose messages we control. Provider output can contain secrets.
    return {
      issue:
        error instanceof EnvironmentError
          ? error.message
          : "Could not read or save the environment files. Check file permissions",
    };
  }
}
