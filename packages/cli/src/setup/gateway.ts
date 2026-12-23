// Asks AI Gateway whether the linked team can serve the models the generated
// agent names. Nothing in setup or the build calls a model, so without this a
// free-tier team deploys an assistant that fails every message. The credential
// is read from .env.local, sent only to AI Gateway, and never printed.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ChatConfig,
  parseChatConfig,
} from "../../templates/base/lib/agent/chat-config.ts";
import { readLocalEnv } from "./stripe.ts";

export type {
  ChatConfig,
  ChatModel,
} from "../../templates/base/lib/agent/chat-config.ts";

const publicCatalog = "https://ai-gateway.vercel.sh/v1/models";
export const GATEWAY_MODELS_URL = `${publicCatalog}?include_availability`;
export const FREE_TIER_MODELS_URL =
  "https://vercel.com/ai-gateway/models?freeTier=true";

export interface GatewayCredential {
  key: "AI_GATEWAY_API_KEY" | "VERCEL_OIDC_TOKEN";
  token: string;
}

/** The credential the app itself would use locally: an explicit key wins over the pulled OIDC token. */
export function gatewayCredential(cwd: string): GatewayCredential | null {
  const env = readLocalEnv(cwd);
  for (const key of ["AI_GATEWAY_API_KEY", "VERCEL_OIDC_TOKEN"] as const) {
    const token = env[key]?.trim();
    if (token) return { key, token };
  }
  return null;
}

/**
 * The primary model followed by the gateway fallbacks, read from the agent's
 * source. An app that computes its model instead of naming it yields nothing,
 * and the check is skipped rather than guessed.
 */
export function agentModels(source: string): string[] {
  const primary = /\bmodel:\s*["'`]([^"'`]+)["'`]/.exec(source)?.[1];
  if (!primary) return [];
  const list = /\bmodels:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? "";
  const fallbacks = [...list.matchAll(/["'`]([^"'`]+)["'`]/g)].map(
    (match) => match[1] as string,
  );
  return [...new Set([primary, ...fallbacks])];
}

export function readAgentModels(cwd: string): string[] {
  const path = join(cwd, "agent/agent.ts");
  if (!existsSync(path)) return [];
  const source = readFileSync(path, "utf8");
  return usesChatConfig(source)
    ? (readChatConfig(cwd)?.automatic.map(({ id }) => id) ?? [])
    : agentModels(source);
}

// Older generated apps name the models inline; keep their upgrade path.
function usesChatConfig(source: string) {
  return /\bconfiguredModels\s*\(/.test(source);
}

export interface ModelVerdict {
  id: string;
  /** `missing` means the catalog has no such model: a typo or a retired id. */
  status: "eligible" | "ineligible" | "unknown" | "missing";
  category?: string;
  reason?: string;
}

export interface GatewayAccess {
  verdicts: ModelVerdict[];
  /** Account admission over HTTP: blocking, verification, funds, and quota. */
  account: "available" | "unavailable" | "unknown";
  /** Every language model this team can call right now, batch variants left out. */
  eligible: string[];
}

export type GatewayCheck =
  | { ok: true; access: GatewayAccess }
  | { ok: false; status?: number; error: string };

export interface CatalogRow {
  name?: string;
  tags?: string[];
  modalities?: { input?: string[]; output?: string[] };
  id?: string;
  type?: string;
  model_eligibility?: { status?: string; category?: string; reason?: string };
}

export function readAccess(body: unknown, models: string[]): GatewayAccess {
  const response = (body ?? {}) as {
    data?: CatalogRow[];
    request_context_availability?: Record<string, unknown>;
  };
  const rows = new Map(
    (response.data ?? []).map((row) => [row.id, row.model_eligibility]),
  );
  const verdicts = models.map((id): ModelVerdict => {
    if (!rows.has(id)) return { id, status: "missing" };
    const eligibility = rows.get(id);
    const status =
      eligibility?.status === "eligible" || eligibility?.status === "ineligible"
        ? eligibility.status
        : "unknown";
    return {
      id,
      status,
      category: eligibility?.category,
      reason: eligibility?.reason,
    };
  });
  const http = response.request_context_availability?.http;
  const admission =
    typeof http === "string"
      ? http
      : (http as { status?: unknown } | undefined)?.status;
  const account =
    admission === "available" || admission === "unavailable"
      ? admission
      : "unknown";
  const eligible = (response.data ?? [])
    .filter(
      (row) =>
        typeof row.id === "string" &&
        row.type === "language" &&
        row.model_eligibility?.status === "eligible" &&
        !row.id.endsWith("-batch"),
    )
    .map((row) => row.id as string);
  return { verdicts, account, eligible };
}

/** True when every blocked model is held back by the team's plan, which is what the free tier looks like. */
export function blockedByPlan(verdicts: ModelVerdict[]): boolean {
  const blocked = verdicts.filter((verdict) => verdict.status === "ineligible");
  return (
    blocked.length > 0 &&
    blocked.every((verdict) => verdict.reason === "plan_restricted")
  );
}

/**
 * Free-tier replacements, best first, all tool-calling. GLM models are left
 * out because they mix Chinese into long English replies. Only models the
 * team can actually call are offered.
 */
export const FREE_TIER_PREFERENCE = [
  "google/gemini-2.5-flash",
  "openai/gpt-5-mini",
  "openai/gpt-4.1-mini",
  "meta/llama-4-maverick",
] as const;

export function pickModels(
  eligible: readonly string[],
): { model: string; fallbacks: string[] } | null {
  const available = FREE_TIER_PREFERENCE.filter((id) => eligible.includes(id));
  const [model, ...rest] = available;
  if (!model) return null;
  return { model, fallbacks: rest.slice(0, 1) };
}

/**
 * Points agent/agent.ts at other models: the `model:` string and the gateway
 * `models: [...]` fallback list. Returns null when either is not written as a
 * literal, so nothing is edited by guesswork.
 */
export function rewriteAgentModels(
  source: string,
  model: string,
  fallbacks: readonly string[],
): string | null {
  const primary = /(\bmodel:\s*)(["'`])[^"'`]+\2/;
  const list = /(\bmodels:\s*)\[[^\]]*\]/;
  if (!primary.test(source)) return null;
  let next = source.replace(
    primary,
    (_, lead, quote) => `${lead}${quote}${model}${quote}`,
  );
  if (list.test(next)) {
    next = next.replace(
      list,
      (_, lead) =>
        `${lead}[${fallbacks.map((id) => JSON.stringify(id)).join(", ")}]`,
    );
  }
  return next;
}

export function writeAgentModels(
  cwd: string,
  model: string,
  fallbacks: readonly string[],
): boolean {
  const path = join(cwd, "agent/agent.ts");
  if (!existsSync(path)) return false;
  const source = readFileSync(path, "utf8");
  const unified = usesChatConfig(source);
  const next = unified ? source : rewriteAgentModels(source, model, fallbacks);
  const config = readChatConfig(cwd);
  if (next === null || (unified && !config)) return false;
  if (config) {
    const ids = [model, ...fallbacks];
    config.automatic = ids.map((id) => ({
      id,
      name: id.split("/").at(-1) ?? id,
      inputs:
        id === "meta/llama-4-maverick"
          ? ["image"]
          : FREE_TIER_PREFERENCE.some((known) => known === id)
            ? ["image", "pdf"]
            : [],
    }));
    config.additional = config.additional.filter(
      (entry) => !ids.includes(entry.id),
    );
    if (
      ![...config.automatic, ...config.additional].some(
        (entry) => entry.id === config.default,
      )
    )
      config.default = "auto";
    writeChatConfig(cwd, config);
  }
  if (!unified) writeFileSync(path, next);
  return true;
}

export async function fetchGatewayCatalog(
  credential: GatewayCredential | null,
  fetchImpl: typeof fetch = fetch,
): Promise<
  | { ok: true; body: { data: CatalogRow[] } }
  | Extract<GatewayCheck, { ok: false }>
> {
  let response: Response;
  try {
    response = await fetchImpl(
      credential ? GATEWAY_MODELS_URL : publicCatalog,
      {
        headers: credential
          ? { Authorization: `Bearer ${credential.token}` }
          : {},
        signal: AbortSignal.timeout(20_000),
      },
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: `AI Gateway answered ${response.status}`,
    };
  }
  try {
    const body = (await response.json()) as { data: CatalogRow[] };
    if (!Array.isArray(body?.data))
      return { ok: false, error: "Invalid Gateway catalog" };
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      error: "AI Gateway returned a response that is not JSON",
    };
  }
}

export async function checkGatewayAccess(
  models: string[],
  credential: GatewayCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<GatewayCheck> {
  const result = await fetchGatewayCatalog(credential, fetchImpl);
  return result.ok
    ? { ok: true, access: readAccess(result.body, models) }
    : result;
}

export function describeVerdict(verdict: ModelVerdict): string {
  if (verdict.status === "missing") return `${verdict.id} (not in the catalog)`;
  const why = [verdict.category, verdict.reason].filter(Boolean).join(": ");
  return why ? `${verdict.id} (${why})` : verdict.id;
}

const configPath = "lib/agent/chat-models.json";

export function readChatConfig(cwd: string): ChatConfig | null {
  const path = join(cwd, configPath);
  if (!existsSync(path)) return null;
  return parseChatConfig(JSON.parse(readFileSync(path, "utf8")));
}

export function writeChatConfig(cwd: string, config: ChatConfig) {
  writeFileSync(join(cwd, configPath), `${JSON.stringify(config, null, 2)}\n`);
}
