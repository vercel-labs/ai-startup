"use server";

import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { session, user, workspaceMember as members } from "@/lib/db/schema";
import { inviteMember } from "./access";
import { member } from "./session";

function memberEmail(data: FormData) {
  return z.string().trim().min(1).max(254).parse(data.get("email"));
}

export async function invite(_previous: string, data: FormData) {
  await member(true);
  try {
    const path = await inviteMember(memberEmail(data));
    revalidatePath("/dashboard/settings");
    return path;
  } catch {
    return "Could not create the invitation. Check the address and existing members.";
  }
}

export async function manageMember(data: FormData) {
  await member(true);
  const email = memberEmail(data);
  const action = z
    .enum(["suspend", "restore", "cancel"])
    .parse(data.get("action"));
  const where = and(eq(members.email, email), eq(members.owner, false));
  if (action === "cancel") {
    await getDb()
      .delete(members)
      .where(and(where, isNull(members.joinedAt)));
  } else {
    const updated = await getDb()
      .update(members)
      .set({ suspended: action === "suspend" })
      .where(and(where, isNotNull(members.joinedAt)))
      .returning({ email: members.email });
    if (updated.length && action === "suspend") {
      const [account] = await getDb()
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, email));
      if (account)
        await getDb().delete(session).where(eq(session.userId, account.id));
    }
  }
  revalidatePath("/dashboard/settings");
}
