import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

// Optimistic redirects only: protected pages/APIs validate the session in Neon.
// Sending signed-in visitors away from the landing page here, rather than in the
// page itself, is what lets that page prerender to a static shell.
export function authMiddleware(request: NextRequest) {
  const hasSessionCookie = Boolean(getSessionCookie(request));

  if (request.nextUrl.pathname === "/") {
    return hasSessionCookie
      ? NextResponse.redirect(new URL("/dashboard/agent", request.url))
      : NextResponse.next();
  }

  if (!hasSessionCookie) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }
  return NextResponse.next();
}
