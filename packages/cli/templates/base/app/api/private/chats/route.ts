import { getAuth } from "@/lib/auth";
import { recentChats } from "@/lib/agent/owner";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session)
    return Response.json(
      { error: "Sign in required" },
      { status: 401, headers },
    );

  const offset = Number(new URL(request.url).searchParams.get("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return Response.json({ error: "Invalid offset" }, { status: 400, headers });
  }
  const pageSize = 20;
  const rows = await recentChats(session.user.id, offset, pageSize + 1);
  return Response.json(
    { chats: rows.slice(0, pageSize), more: rows.length > pageSize },
    { headers },
  );
}
