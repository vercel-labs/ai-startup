import type { ConnectTokenSubject } from "@vercel/connect";
import { ConnectError, getToken } from "@vercel/connect";
import { CONNECT_ISSUER } from "./auth/issuer.ts";
import {
  type IntegrationId,
  integrationIds,
  integrations,
} from "./integrations.ts";

// `ConnectUserTokenSubject` is not exported from the package root, so the user
// arm is narrowed out of the union instead.
export function userSubject(
  userId: string,
): Extract<ConnectTokenSubject, { type: "user" }> {
  return { type: "user", id: userId, issuer: CONNECT_ISSUER };
}

// Connect returns these when the connector is healthy but this user has not
// granted it yet. Any other failure is a setup problem, not a missing grant.
const NEEDS_USER = new Set(["no_token", "user_authorization_required"]);

// A connector setup never created answers 404 not_found, and one that exists
// but is not attached to this project answers 403 forbidden, on every lookup.
// The agent probes every integration on every turn, so either answer is
// remembered for a minute and warned about once per process. Expiring it lets
// a connector created or attached later reach a running instance without a
// redeploy.
const UNAVAILABLE_RECHECK_MS = 60_000;
const unavailableUntil = new Map<IntegrationId, number>();
const warned = new Set<string>();

export type IntegrationStatus = "connected" | "disconnected" | "not-configured";

// A live token is the only proof of a working grant, so status is a probe
// rather than stored state; Connect owns the tokens and this app stores none.
// The probe skips the SDK's token cache: Disconnect revokes the grant in the
// instance that ran it, and the agent runs in others, where a cached token kept
// a disconnected service usable until it expired. The agent probes once per
// turn, and its tool calls then reuse the token this probe cached.
export async function readIntegrationStatus(
  id: IntegrationId,
  userId: string,
): Promise<IntegrationStatus> {
  if ((unavailableUntil.get(id) ?? 0) > Date.now()) return "not-configured";
  try {
    await getToken(
      integrations[id].connector,
      { subject: userSubject(userId) },
      { forceRefresh: true },
    );
    unavailableUntil.delete(id);
    return "connected";
  } catch (error) {
    const code = error instanceof ConnectError ? error.code : undefined;
    if (code && NEEDS_USER.has(code)) {
      unavailableUntil.delete(id);
      return "disconnected";
    }
    const setupProblem = error instanceof ConnectError && setupHint(error, id);
    if (setupProblem) {
      if (!warned.has(setupProblem)) {
        warned.add(setupProblem);
        console.warn(setupProblem);
      }
      unavailableUntil.set(id, Date.now() + UNAVAILABLE_RECHECK_MS);
      return "not-configured";
    }
    // A quota 429 or an expired local OIDC token hides the integration the
    // same way a missing connector does, so the cause has to reach the log.
    console.error(
      `Connect token lookup for integration "${id}" failed`,
      describeError(error),
    );
    return "not-configured";
  }
}

function setupHint(error: ConnectError, id: IntegrationId) {
  const { connector } = integrations[id];
  if (error.status === 404 && error.code === "not_found") {
    return `Connector ${connector} for integration "${id}" does not exist. Run \`npx ai-startup setup\` to create it.`;
  }
  if (error.status === 403 && error.code === "forbidden") {
    return `Connector ${connector} for integration "${id}" is not attached to this project. Run \`vercel connect attach ${connector} --yes\`.`;
  }
  return undefined;
}

// Only the error's identity fields: a rejected request's body or headers are
// never logged, so no credential can reach the log through this path.
function describeError(error: unknown) {
  if (error instanceof ConnectError) {
    return {
      name: error.name,
      code: error.code,
      status: error.status,
      message: error.message,
    };
  }
  if (error instanceof Error)
    return { name: error.name, message: error.message };
  return { message: String(error) };
}

export async function readIntegrationStatuses(userId: string) {
  return Promise.all(
    integrationIds.map((id) => readIntegrationStatus(id, userId)),
  );
}
