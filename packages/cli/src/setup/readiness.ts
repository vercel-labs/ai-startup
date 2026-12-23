import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type GatewayStatus,
  gatewayStatus,
} from "../../templates/base/lib/agent/gateway-status.ts";
import {
  checkGatewayAccess,
  gatewayCredential,
  readAgentModels,
} from "./gateway.ts";
import { run } from "./process.ts";
import { type ProjectLink, scopeArgs } from "./vercel.ts";

export async function localGateway(
  root: string,
  models = readAgentModels(root),
) {
  if (!models.length)
    return { status: "unverified" as const, reason: "model not readable" };
  const credential = gatewayCredential(root);
  if (!credential)
    return {
      status: "unverified" as const,
      reason: "no AI Gateway credential",
    };
  const result = await checkGatewayAccess(models, credential);
  if (!result.ok)
    return {
      status: "unverified" as const,
      reason:
        result.status === 401 || result.status === 403
          ? "credential rejected"
          : "could not check",
      detail: result.error,
      credential: credential.key,
    };
  return {
    status: gatewayStatus(
      result.access.account,
      result.access.verdicts[0]?.status,
    ),
    access: result.access,
  };
}

export type HostedReadiness = {
  status: GatewayStatus;
  database?: "ready" | "missing" | "unavailable";
  gateway?: GatewayStatus;
};

// Only invoked after independently verifying that the deployment belongs to
// this project. vercel curl can reach protected previews without exposing a
// protection bypass token or pulling production secrets onto the workstation.
export async function hostedReadiness(
  root: string,
  link: ProjectLink,
  host: string,
): Promise<HostedReadiness> {
  if (
    !/^[A-Za-z0-9.-]+$/.test(host) ||
    !existsSync(join(root, "app/api/health/assistant/route.ts"))
  )
    return { status: "unverified" };
  const result = await run(
    "vercel",
    [
      "curl",
      "/api/health/assistant",
      "--deployment",
      `https://${host}`,
      ...scopeArgs(link),
      "--",
      "--max-time",
      "8",
      "--silent",
    ],
    { cwd: root, timeoutMs: 15_000 },
  );
  if (result.code === 0) {
    try {
      const { ready, database, gateway } = JSON.parse(result.stdout);
      if (
        ["ready", "missing", "unavailable"].includes(database) &&
        ["ready", "blocked", "unverified"].includes(gateway)
      ) {
        return {
          status:
            ready === true && database === "ready" && gateway === "ready"
              ? "ready"
              : database !== "ready" || gateway === "blocked"
                ? "blocked"
                : "unverified",
          database,
          gateway,
        };
      }
    } catch {
      // Older or protected deployments may return HTML instead of the probe.
    }
  }
  return { status: "unverified" };
}

export function hostedReadinessDetail(readiness: HostedReadiness) {
  if (readiness.status === "ready")
    return "Target database schema and primary model verified";
  if (readiness.database === "missing")
    return "Apply versioned migrations to the target database, then run doctor";
  if (readiness.database === "unavailable")
    return "Check the deployed database connection";
  if (readiness.gateway === "blocked")
    return "Check model access and billing in AI Gateway";
  return "Assistant access unverified. Run doctor after the deployed app is reachable.";
}
