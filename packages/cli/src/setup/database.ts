import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./process.ts";

type Env = Record<string, string | undefined>;

export function neonConnectionProblem(value: string): string | undefined {
  if (!value) return;
  const url = URL.parse(value);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname.toLowerCase().endsWith(".neon.tech") ||
    !url.username ||
    !url.password ||
    /[\s#$"'`]/.test(value)
  )
    return "Paste a Neon Postgres URL with an encoded password, or leave blank to stop.";
}

export function databaseIssue(
  env: Env,
  supportsOidc = true,
): string | undefined {
  return validateDatabaseSettings(env, supportsOidc)?.issue;
}

export function validateDatabaseSettings(
  env: Env,
  supportsOidc = true,
): { issue: string; retryable?: boolean } | undefined {
  // Keep the two connection strings together, as in the generated getEnv().
  const prefix = env.APP_DATABASE_URL ? "APP_" : "";
  const pooled = `${prefix}DATABASE_URL`;
  if (!env[pooled]) return { issue: "DATABASE_URL missing", retryable: true };
  for (const key of [pooled, `${pooled}_UNPOOLED`]) {
    const value = env[key];
    if (value === undefined) continue;
    const url = URL.parse(value);
    if (
      !url ||
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname
    )
      return { issue: `${key} is not a valid Postgres URL` };
    if (url.hostname.toLowerCase().endsWith(".neon.tech") && !url.password) {
      if (!supportsOidc)
        return {
          issue: `${key} requires a password in this older app. Use APP_DATABASE_URL or update the app for Neon OIDC.`,
        };
      if (!env.VERCEL_OIDC_TOKEN)
        return {
          issue: `${key} needs Vercel OIDC. Pull the Development environment from the linked Vercel project and retry.`,
          retryable: true,
        };
    }
  }
  const main = URL.parse(env[pooled] ?? "");
  const direct = URL.parse(env[`${pooled}_UNPOOLED`] ?? "");
  if (main && direct) {
    const endpoint = (url: URL) =>
      url.hostname.toLowerCase().replace(/-pooler\./, ".");
    if (
      main.pathname !== direct.pathname ||
      (main.hostname.endsWith(".neon.tech") &&
        endpoint(main) !== endpoint(direct))
    ) {
      return {
        issue:
          "The pooled and direct URLs must point to the same development database.",
      };
    }
  }
}

export function deploymentDatabaseIssue(
  env: Env,
  keys: string[],
  environment: string,
) {
  const key = env.APP_DATABASE_URL ? "APP_DATABASE_URL" : "DATABASE_URL";
  if (!keys.includes(key))
    return `Set ${key} in Vercel ${environment} before deploying.`;
}

export function schemaVersion(cwd: string) {
  const dir = join(cwd, "lib", "db", "schema");
  const hash = createHash("sha256");
  for (const file of readdirSync(dir, {
    recursive: true,
    encoding: "utf8",
  }).sort()) {
    if (file.endsWith(".ts"))
      hash.update(file).update(readFileSync(join(dir, file)));
  }
  return hash.digest("hex");
}

export function hasProbe(cwd: string) {
  return existsSync(join(cwd, "scripts/check-db.mjs"));
}

export function dependenciesInstalled(cwd: string) {
  return [
    "drizzle-kit/bin.cjs",
    "next/package.json",
    ...(hasProbe(cwd) ? ["pg/package.json", "tsx/package.json"] : []),
  ].every((file) => existsSync(join(cwd, "node_modules", file)));
}

export function databaseEnvironment(env: Env) {
  // Node --env-file gives inherited shell variables priority. A user may
  // have a different project exported in this shell. Pin both URL pairs.
  const values: Env = {};
  for (const key of [
    "DATABASE_URL",
    "DATABASE_URL_UNPOOLED",
    "APP_DATABASE_URL",
    "APP_DATABASE_URL_UNPOOLED",
    "VERCEL_OIDC_TOKEN",
    "PGPASSWORD",
  ]) {
    values[key] = env[key];
  }
  return values;
}

export async function probeDatabase(
  cwd: string,
  env: Env,
): Promise<keyof typeof probeHint> {
  const result = await run(
    process.execPath,
    [
      "--conditions=react-server",
      "--env-file-if-exists=.env.local",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--import",
      "tsx",
      "./scripts/check-db.mjs",
    ],
    { cwd, timeoutMs: 65000, env: databaseEnvironment(env) },
  );
  switch (result.code) {
    case 0:
      return "ready";
    case 3:
      return "empty";
    case 4:
      return "partial";
    case 78:
      return "auth";
    case 75:
      return "unavailable";
    default:
      return "error";
  }
}

export const probeHint = {
  ready: "Expected tables and columns verified",
  empty: "Schema missing",
  partial: "Schema incomplete. Review changes before applying SQL.",
  auth: "Token failed before SQL ran. Refresh the Development environment and check Neon access.",
  unavailable:
    "Cannot connect to the development database. Check its status and connection.",
  error:
    "Database check failed. Check dependencies and run db:check in the app.",
};
