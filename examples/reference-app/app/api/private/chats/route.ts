import { type ChatCursor, chatCursor } from "@/lib/agent/chat-history";
import { recentChats } from "@/lib/agent/owner";
import { getAuth } from "@/lib/auth";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session)
    return Response.json(
      { error: "Sign in required" },
      { status: 401, headers },
    );

  let cursor: ChatCursor | null;
  try {
    cursor = chatCursor(new URL(request.url).searchParams);
  } catch {
    return Response.json({ error: "Invalid cursor" }, { status: 400, headers });
  }
  const pageSize = 20;
  const rows = await recentChats(session.user.id, cursor, pageSize + 1);
  const last = rows[pageSize - 1];
  return Response.json(
    {
      chats: rows.slice(0, pageSize).map(({ id, title }) => ({ id, title })),
      cursor:
        last && rows.length > pageSize
          ? { id: last.id, updatedAt: last.updatedAt }
          : null,
    },
    { headers },
  );
}
