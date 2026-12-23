export type ChatCursor = { id: string; updatedAt: string };
export type ChatPage = {
  chats: { id: string; title: string }[];
  cursor: ChatCursor | null;
};

export function chatCursor(params: URLSearchParams): ChatCursor | null {
  const id = params.get("id");
  const updatedAt = params.get("before");
  if (id === null && updatedAt === null) return null;
  if (!id || !/^[A-Za-z0-9_-]{1,200}$/.test(id) || !updatedAt)
    throw new Error("Invalid chat cursor");
  const time = new Date(updatedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== updatedAt)
    throw new Error("Invalid chat cursor");
  return { id, updatedAt };
}
