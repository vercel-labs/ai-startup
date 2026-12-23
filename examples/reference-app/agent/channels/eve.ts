import {
  defineChannel,
  GET,
  POST,
  type HttpRouteDefinition,
} from "eve/channels";
import { type AuthFn, ForbiddenError, HttpError } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";
import { chatInput } from "@/lib/agent/chat-input";
import { uploadPolicy } from "@/lib/agent/chat-models";
import { ownsSession, recordChat, touchChat } from "@/lib/agent/owner";
import { scheduleRoute } from "@/lib/agent/schedule-route";
import { attachmentByteLimit } from "@/lib/agent/upload-budget";
import { getAuth } from "@/lib/auth";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";
import { agentAdmission, readQuota } from "@/lib/billing/usage";

const sessions = new WeakMap<
  Request,
  ReturnType<ReturnType<typeof getAuth>["api"]["getSession"]>
>();
function requestSession(request: Request) {
  let session = sessions.get(request);
  if (!session) {
    session = getAuth().api.getSession({ headers: request.headers });
    sessions.set(request, session);
  }
  return session;
}

const sessionPath = "/eve/v1/session";

// Route auth proves who is calling; it does not scope a session to the user who
// started it. Conversation ownership is checked here so one signed-in user
// cannot read or continue another user's session.
const appSession: AuthFn<Request> = async (request) => {
  const session = await requestSession(request);
  if (!session) return null;
  const [, , , , sessionId, action] = new URL(request.url).pathname.split("/");
  if (sessionId && !(await ownsSession(session.user.id, sessionId)))
    throw new ForbiddenError({
      code: "session_not_found",
      message: "That conversation is not available.",
    });
  // Cancel and end must work even if a running call used the last tokens.
  // An initial delivery is checked in onMessage so recovering an accepted
  // operation can still repair its index after reaching quota.
  if (
    request.method === "POST" &&
    sessionId &&
    (!action || action === "compact")
  ) {
    const denial = await agentAdmission(session.user.id);
    if (denial) throw new ForbiddenError(denial);
  }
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
    attributes: {
      timezone: timezoneOf(request),
      chatModel: request.headers.get("x-chat-model") ?? "auto",
    },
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
      const creating = route.path === sessionPath;
      const continuing = route.path === `${sessionPath}/:sessionId`;
      if (!creating && !continuing) return route.handler(request, args);
      const session = await requestSession(request);
      if (!session) return route.handler(request, args);
      let dispatch = request;
      let input: { message?: unknown } | undefined;
      if (creating) {
        const operationId = request.headers.get("x-chat-operation");
        if (operationId !== null && !/^[a-f0-9-]{36}$/.test(operationId))
          return Response.json(
            { ok: false, code: "invalid_chat_operation" },
            { status: 400 },
          );
        input = await request
          .clone()
          .json()
          .catch(() => undefined);
        if (
          operationId &&
          input &&
          typeof input === "object" &&
          !Array.isArray(input)
        ) {
          // Eve resolves operationId within the authenticated principal's
          // namespace before dispatching. A replay returns its original session.
          const headers = new Headers(request.headers);
          headers.delete("content-length");
          dispatch = new Request(request.url, {
            method: "POST",
            headers,
            body: JSON.stringify({ ...input, operationId }),
            signal: request.signal,
          });
          sessions.set(dispatch, Promise.resolve(session));
        }
      }
      const response = await route.handler(dispatch, args);
      if (response.status !== 202) return response;
      // Eve has already accepted the delivery. An ordering update must
      // never turn that success into a retry, but a new session cannot
      // be opened until its ownership is recorded.
      try {
        if (creating) {
          const { sessionId } = await response.clone().json();
          await recordChat(session.user.id, sessionId, input?.message);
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

const standard = eveChannel({
  auth: appSession,
  uploadPolicy,
  async onMessage({ eve }, message) {
    const auth = eve.caller;
    const files = chatInput(auth?.attributes.chatModel, message);
    if (auth) {
      if (!eve.sessionId) {
        const denial = await agentAdmission(auth.principalId);
        if (denial) throw new ForbiddenError(denial);
      }
      if (files.length) {
        const { remaining } = await readQuota(auth.principalId);
        if (
          files.reduce((sum, file) => sum + file.size, 0) >
          attachmentByteLimit(remaining)
        )
          throw new HttpError(403, { code: "attachment_budget" });
      }
    }
    return { auth };
  },
});

// Health, sessions, personal schedules and OAuth callbacks only. No
// task-input surface and no agent inspection. The framework's own health route
// is replaced because an uptime probe must not be cached by a CDN.
export default defineChannel<undefined, void, { address: string }>({
  uploadPolicy,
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
