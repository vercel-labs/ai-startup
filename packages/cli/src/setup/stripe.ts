// Thin wrappers around the Stripe CLI and the local env file it needs. The
// secret key reaches the CLI through `STRIPE_API_KEY` in the child's
// environment, which the Stripe CLI honours ahead of `--api-key` and
// `stripe login`; it is never placed in argv and never printed.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv as parseLocalFile } from "node:util";
import { which } from "./process.ts";
import { atomicWrite } from "./progress.ts";

export function stripeInstalled(): boolean {
  return which("stripe") !== null;
}

/** Parses `.env.local` into key/value pairs. Values are unquoted; comments and blanks are skipped. */
export function readLocalEnv(cwd: string): Record<string, string | undefined> {
  const path = join(cwd, ".env.local");
  if (!existsSync(path)) return {};
  return parseLocalFile(readFileSync(path, "utf8"));
}

export function parseEnv(source: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of source.split("\n")) {
    const match = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(
      rawLine,
    );
    if (!match?.[1]) continue;
    let value = (match[2] ?? "").trim();
    const quoted = /^(["'])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2] ?? "";
    values[match[1]] = value;
  }
  return values;
}

/**
 * Sets one variable in `.env.local`, replacing an existing line or appending.
 * The file keeps its 0600 mode; the value is never echoed by this function.
 */
export function writeLocalEnv(cwd: string, key: string, value: string): void {
  const path = join(cwd, ".env.local");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  const pattern = new RegExp(`^(?:export\\s+)?${key}\\s*=.*$`, "m");
  const next = pattern.test(current)
    ? current.replace(pattern, () => `${key}=${value}`)
    : `${current.trimEnd()}${current.trim() === "" ? "" : "\n\n"}${key}=${value}\n`;
  atomicWrite(path, next);
}

/**
 * Whether a Stripe secret key addresses a live account. The generator seeds
 * `.env.local` with the `.env.example` placeholder (`sk_test_...`), which has
 * the right prefix and nothing after it, so a real key body is required.
 */
export function keyMode(secretKey: string): "live" | "test" | null {
  const match = /^(?:sk|rk)_(live|test)_[A-Za-z0-9]{8,}$/.exec(secretKey);
  return match ? (match[1] as "live" | "test") : null;
}

/** A real signing secret, as opposed to the `whsec_...` placeholder. */
export function isWebhookSecret(value: unknown): value is string {
  return typeof value === "string" && /^whsec_[A-Za-z0-9]{8,}$/.test(value);
}

/**
 * Reads the API object out of a Stripe CLI response. Resource commands print
 * the raw JSON body; when stdout is not a terminal it arrives uncoloured, but
 * a stray progress line before it would still break a bare `JSON.parse`.
 */
export function parseStripeJson(
  stdout: string,
): Record<string, unknown> | null {
  const start = stdout.indexOf("{");
  if (start === -1) return null;
  try {
    const parsed = JSON.parse(stdout.slice(start)) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The `id` of a created object, or null when the response was not one. */
export function objectId(stdout: string): string | null {
  const parsed = parseStripeJson(stdout);
  return typeof parsed?.id === "string" ? parsed.id : null;
}

/** The first price in a `prices list` response, or null when none matched. */
export function firstListedId(stdout: string): string | null {
  const parsed = parseStripeJson(stdout);
  const data = parsed?.data;
  if (!Array.isArray(data) || data.length === 0) return null;
  const first = data[0] as Record<string, unknown>;
  return typeof first.id === "string" ? first.id : null;
}

/** The signing secret Stripe returns only on `webhook_endpoints create`. */
export function endpointSecret(stdout: string): string | null {
  const parsed = parseStripeJson(stdout);
  const secret = parsed?.secret;
  return isWebhookSecret(secret) ? secret : null;
}

/** `stripe listen --print-secret` prints the secret alone on stdout. */
export function listenSecret(stdout: string): string | null {
  const match = /whsec_[A-Za-z0-9]{8,}/.exec(stdout);
  return match ? match[0] : null;
}
