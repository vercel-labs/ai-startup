import { getAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Stable reference-app smoke surface; Better Auth's client uses /get-session.
export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  return Response.json(session ? { user: session.user } : null, {
    headers: { "Cache-Control": "no-store" },
  });
}
