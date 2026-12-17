import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { developmentSchema } from "@/lib/db/development";
import { conversation } from "@/lib/db/schema/conversations";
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
  offset: number,
  limit: number,
) {
  if ((await developmentSchema()).localChats)
    return localChats().recent(userId, offset, limit);
  return getDb()
    .select({ id: conversation.sessionId, title: conversation.title })
    .from(conversation)
    .where(eq(conversation.userId, userId))
    .orderBy(desc(conversation.updatedAt), desc(conversation.sessionId))
    .offset(offset)
    .limit(limit);
}

export async function recordChat(
  userId: string,
  sessionId: string,
  message: unknown,
) {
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
