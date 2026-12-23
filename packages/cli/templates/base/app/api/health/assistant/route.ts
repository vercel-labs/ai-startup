import { getVercelOidcToken } from "@vercel/oidc";
import { automaticModels } from "@/lib/agent/chat-models";
import { gatewayStatus } from "@/lib/agent/gateway-status";
import { schemaReadiness } from "@/lib/db/schema-readiness";

async function gatewayReadiness() {
  try {
    const token =
      process.env.AI_GATEWAY_API_KEY?.trim() || (await getVercelOidcToken());
    if (!token) return "unverified";
    const response = await fetch(
      "https://ai-gateway.vercel.sh/v1/models?include_availability",
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5_000),
        cache: "no-store",
      },
    );
    if (!response.ok) return "unverified";
    const body = await response.json();
    const account = body?.request_context_availability?.http;
    if (!Array.isArray(body?.data)) return "unverified";
    const primary = body.data.find(
      (model: { id?: string }) => model?.id === automaticModels[0]?.id,
    );
    return gatewayStatus(
      typeof account === "string" ? account : account?.status,
      primary ? primary.model_eligibility?.status : "missing",
    );
  } catch {
    return "unverified";
  }
}

async function check() {
  const [database, gateway] = await Promise.all([
    schemaReadiness(),
    gatewayReadiness(),
  ]);
  return {
    ready: database === "ready" && gateway === "ready",
    database,
    gateway,
  };
}

// Public diagnostics contain only coarse statuses. Share concurrent calls and
// briefly reuse the result to avoid a provider request for every health probe.
let latest: { until: number; result: ReturnType<typeof check> } | undefined;

export async function GET() {
  if (!latest || latest.until <= Date.now())
    latest = { until: Date.now() + 15_000, result: check() };
  const result = await latest.result;
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
