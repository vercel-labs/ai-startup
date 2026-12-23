import "server-only";
import { and, desc, eq, lt, or } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { developmentSchema } from "@/lib/db/development";
import { conversation } from "@/lib/db/schema/conversations";
import type { ChatCursor } from "./chat-history";
import { localChats } from "./local-chats";

function owned(userId: string, sessionId: string) {
  return and(
    eq(conversation.userId, userId),
    eq(conversation.sessionId, sessionId),
  );
}

export async function ownsSession(userId: string, sessionId: string) {
  if ((await developmentSchema()).localChats)
    return localChats().owns(userId, sessionId);
  const [row] = await getDb()
    .select({ id: conversation.sessionId })
    .from(conversation)
    .where(owned(userId, sessionId));
  return Boolean(row);
}

export async function recentChats(
  userId: string,
  cursor: ChatCursor | null,
  limit: number,
) {
  if ((await developmentSchema()).localChats)
    return localChats().recent(userId, cursor, limit);
  const before = cursor ? new Date(cursor.updatedAt) : null;
  const rows = await getDb()
    .select({
      id: conversation.sessionId,
      title: conversation.title,
      updatedAt: conversation.updatedAt,
    })
    .from(conversation)
    .where(
      and(
        eq(conversation.userId, userId),
        cursor && before
          ? or(
              lt(conversation.updatedAt, before),
              and(
                eq(conversation.updatedAt, before),
                lt(conversation.sessionId, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(conversation.updatedAt), desc(conversation.sessionId))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function recordChat(
  userId: string,
  sessionId: string,
  message: unknown,
) {
  if (Array.isArray(message)) {
    message =
      message.find((part) => part?.type === "text")?.text ??
      message.find((part) => part?.type === "file")?.filename;
  }
  const title =
    typeof message === "string" ? message.trim().replace(/\s+/g, " ") : "";
  const label = Array.from(title).slice(0, 80).join("") || "New chat";
  if ((await developmentSchema()).localChats)
    return localChats().record(userId, sessionId, label);
  await getDb()
    .insert(conversation)
    .values({
      userId,
      sessionId,
      title: label,
    })
    // Eve can redeliver an occurrence with the same session ID.
    .onConflictDoNothing({ target: conversation.sessionId });
}

export async function touchChat(userId: string, sessionId: string) {
  if ((await developmentSchema()).localChats)
    return localChats().touch(userId, sessionId);
  await getDb()
    .update(conversation)
    .set({ updatedAt: new Date() })
    .where(owned(userId, sessionId));
}
