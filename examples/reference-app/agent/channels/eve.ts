import { defineChannel, GET, type HttpRouteDefinition } from "eve/channels";
import { type AuthFn, ForbiddenError } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";
import { ownerCookie, ownsSession } from "@/lib/agent/owner";
import { getAuth } from "@/lib/auth";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";
import { agentAdmission } from "@/lib/billing/usage";

// Route auth proves who is calling; it does not scope a session to the user who
// started it. Conversation ownership is checked here so one signed-in user
// cannot read or continue another user's session.
const appSession: AuthFn<Request> = async (request) => {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return null;
  // Plan and quota gate writes only: an over-quota user can still open and
  // read their transcript, they just cannot start or continue a turn.
  if (request.method !== "GET") {
    const denial = await agentAdmission(session.user.id);
    if (denial) throw new ForbiddenError(denial);
  }
  const sessionId = new URL(request.url).pathname.split("/")[4];
  if (sessionId && !ownsSession(request, session.user.id, sessionId))
    throw new ForbiddenError({
      code: "session_not_found",
      message: "That conversation is not available.",
    });
  return {
    authenticator: "better-auth",
    // Pinned so the Connect grants this session reaches are the ones the
    // integrations page created; eve would otherwise derive it from
    // `authenticator`.
    issuer: CONNECT_ISSUER,
    principalType: "user",
    principalId: session.user.id,
    // The browser's IANA zone, checked against the runtime's own list before
    // anything downstream formats a date with it.
    attributes: { timezone: timezoneOf(request) },
  };
};

const ZONES = new Set(Intl.supportedValuesOf("timeZone"));

function timezoneOf(request: Request): string {
  const header = request.headers.get("x-timezone");
  return header && ZONES.has(header) ? header : "UTC";
}

// The new session ID exists only on the create response, so the ownership
// cookie is set there. A session with no owner cookie is unreachable, including
// by its creator, so report the failure instead of returning an orphan ID.
function recordOwner(route: HttpRouteDefinition): HttpRouteDefinition {
  return {
    ...route,
    async handler(request, args) {
      const response = await route.handler(request, args);
      if (response.status !== 202) return response;
      const [session, body] = await Promise.all([
        getAuth().api.getSession({ headers: request.headers }),
        response.clone().json() as Promise<{ sessionId: string }>,
      ]);
      const cookie =
        session &&
        ownerCookie(
          session.user.id,
          body.sessionId,
          new URL(request.url).protocol === "https:",
        );
      if (cookie) {
        const owned = new Response(response.body, response);
        owned.headers.append("Set-Cookie", cookie);
        return owned;
      }
      return Response.json(
        { ok: false, code: "agent_unavailable" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    },
  };
}

const standard = eveChannel({ auth: appSession, uploadPolicy: "disabled" });

// Health, the session routes, and the connection OAuth callback only: no
// task-input surface and no agent inspection. The framework's own health route
// is replaced because an uptime probe must not be cached by a CDN.
export default defineChannel({
  routes: [
    GET("/eve/v1/health", async () =>
      Response.json(
        { ok: true, status: "ready" },
        { headers: { "Cache-Control": "no-store" } },
      ),
    ),
    ...standard.routes.flatMap((route) => {
      if (route.transport === "websocket") return [];
      // A connection's OAuth callback carries eve's own single-use capability
      // token in the path, so the framework registers it without the channel's
      // auth on purpose: Vercel Connect must be able to complete an
      // authorization server-side, with no session cookie. Dropping it leaves
      // the turn parked forever and the redirect from Connect 404s.
      if (route.path.startsWith("/eve/v1/connections/")) return [route];
      if (!route.path.startsWith("/eve/v1/session")) return [];
      return [route.path === "/eve/v1/session" ? recordOwner(route) : route];
    }),
  ],
});
