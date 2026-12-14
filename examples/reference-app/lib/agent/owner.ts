import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";

// Conversations are not stored, so ownership travels with the browser instead:
// the create response sets an HttpOnly cookie scoped to that one session's
// routes, signed over the creating user, the session ID, and an expiry. A
// session ID alone, or a cookie minted for another user, is refused.
const COOKIE = "agent_session";
const TTL_SECONDS = 60 * 60;
const SESSION_ID = /^[A-Za-z0-9_-]{1,200}$/;

function sign(userId: string, sessionId: string, expires: number) {
  return createHmac("sha256", getEnv().BETTER_AUTH_SECRET)
    .update(`agent-session\0${userId}\0${sessionId}\0${expires}`)
    .digest();
}

/** A `Set-Cookie` value, or undefined for an ID unfit for a cookie path. */
export function ownerCookie(
  userId: string,
  sessionId: string,
  secure: boolean,
): string | undefined {
  if (!SESSION_ID.test(sessionId)) return undefined;
  const expires = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const value = `${expires}.${sign(userId, sessionId, expires).toString("base64url")}`;
  return [
    `${COOKIE}=${value}`,
    `Path=/eve/v1/session/${sessionId}`,
    `Max-Age=${TTL_SECONDS}`,
    "HttpOnly",
    "SameSite=Strict",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function ownsSession(
  request: Request,
  userId: string,
  sessionId: string,
): boolean {
  const now = Math.floor(Date.now() / 1000);
  for (const pair of request.headers.get("cookie")?.split(";") ?? []) {
    const [name, value] = pair.trim().split("=", 2);
    if (name !== COOKIE || !value) continue;
    const [expiresText, signature] = value.split(".", 2);
    const expires = Number(expiresText);
    if (!Number.isSafeInteger(expires) || expires <= now || !signature)
      continue;
    const given = Buffer.from(signature, "base64url");
    const expected = sign(userId, sessionId, expires);
    if (given.length === expected.length && timingSafeEqual(given, expected))
      return true;
  }
  return false;
}
