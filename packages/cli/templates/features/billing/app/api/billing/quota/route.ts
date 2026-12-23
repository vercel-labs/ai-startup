import { getAuth } from "@/lib/auth";
import { readQuota } from "@/lib/billing/usage";

// Eve 1.10 drops the hook's reason on cancellation. Confirm the signed-in
// user's limit without resubmitting the message or starting another turn.
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return new Response(null, { status: 401, headers });
  const { exceeded, remaining } = await readQuota(session.user.id);
  return Response.json({ exceeded, remaining }, { headers });
}
