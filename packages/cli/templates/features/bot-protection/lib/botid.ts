import { checkBotId } from "botid/server";

export const botIdProtectedRoutes = [
  { path: "/api/auth/sign-up/email", method: "POST" },
  { path: "/api/auth/sign-in/email", method: "POST" },
];

export function isBotIdProtectedRoute(pathname: string, method: string) {
  return botIdProtectedRoutes.some(
    (route) => route.path === pathname && route.method === method,
  );
}

/**
 * Returns a 403 for a request Vercel classifies as automated, or null to let
 * it through. The auth route calls this before Better Auth sees the request,
 * so a rejected attempt never reaches password verification.
 */
export async function rejectAuthBots(
  request: Request,
): Promise<Response | null> {
  const pathname = new URL(request.url).pathname;
  if (!isBotIdProtectedRoute(pathname, request.method)) return null;

  const verification = await checkBotId({
    // BotID classification is supplied by Vercel. Keep local production smoke
    // tests and non-Vercel development from making a hosted check.
    developmentOptions: { isDevelopment: process.env.VERCEL !== "1" },
  });
  if (!verification.isBot) return null;

  return Response.json(
    {
      code: "bot_detected",
      message: "Automated authentication attempts are not allowed.",
    },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
