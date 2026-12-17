import type { RouteHandlerArgs } from "eve/channels";
import { getAuth } from "@/lib/auth";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";

export async function scheduleRoute(
  request: Request,
  { invokeTool }: RouteHandlerArgs,
) {
  const json = (data: unknown, status = 200) =>
    Response.json(data, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return json({ ok: false }, 401);
  const url = new URL(request.url);
  let input: unknown;
  if (request.method === "GET") {
    input = {
      action: "list",
      cursor: url.searchParams.get("cursor") ?? undefined,
    };
  } else {
    if (
      request.headers.get("sec-fetch-site") !== "same-origin" ||
      request.headers.get("content-type") !== "application/json"
    )
      return json({ ok: false }, 403);
    input = await request.json().catch(() => null);
    if (!input) return json({ ok: false }, 400);
  }
  const result = await invokeTool("schedule_dashboard", input, {
    auth: {
      authenticator: "better-auth",
      issuer: CONNECT_ISSUER,
      principalType: "user",
      principalId: session.user.id,
      attributes: { scheduleDashboard: "true" },
    },
  });
  return result.outcome === "completed"
    ? json(result.output)
    : json({ ok: false }, 502);
}
