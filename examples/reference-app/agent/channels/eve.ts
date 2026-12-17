import {
  defineChannel,
  GET,
  POST,
  type HttpRouteDefinition,
} from "eve/channels";
import { type AuthFn, ForbiddenError } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";
import { ownsSession, recordChat, touchChat } from "@/lib/agent/owner";
import { scheduleRoute } from "@/lib/agent/schedule-route";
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
  if (sessionId && !(await ownsSession(session.user.id, sessionId)))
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

// Index the ID issued by Eve before the client starts reading the stream.
// Only accepted turns move an existing conversation to the top of the list.
function trackChat(route: HttpRouteDefinition): HttpRouteDefinition {
  return {
    ...route,
    async handler(request, args) {
      if (request.method !== "POST") return route.handler(request, args);
      const creating = route.path === "/eve/v1/session";
      const input = creating ? request.clone() : null;
      const response = await route.handler(request, args);
      if (response.status !== 202) return response;
      // Eve has already accepted the delivery. An ordering update must
      // never turn that success into a retry, but a new session cannot
      // be opened until its ownership is recorded.
      try {
        const session = await getAuth().api.getSession({
          headers: request.headers,
        });
        if (!session) return Response.json({ ok: false }, { status: 401 });
        if (input) {
          const { sessionId } = await response.clone().json();
          const body = await input.json().catch(() => null);
          await recordChat(session.user.id, sessionId, body?.message);
        } else {
          const id = new URL(request.url).pathname.split("/")[4];
          if (id) await touchChat(session.user.id, id);
        }
      } catch {
        console.error("Could not update chat history after delivery");
        if (creating)
          return Response.json(
            { ok: false, code: "chat_index_failed" },
            { status: 503 },
          );
      }
      return response;
    },
  };
}

const standard = eveChannel({ auth: appSession, uploadPolicy: "disabled" });

// Health, sessions, personal schedules and OAuth callbacks only. No
// task-input surface and no agent inspection. The framework's own health route
// is replaced because an uptime probe must not be cached by a CDN.
export default defineChannel<undefined, void, { address: string }>({
  async receive({ message, target, ...options }, { from }) {
    return from(target.address).send(message, options);
  },
  routes: [
    GET("/eve/v1/schedules", scheduleRoute),
    POST("/eve/v1/schedules", scheduleRoute),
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
      return [trackChat(route)];
    }),
  ],
});
