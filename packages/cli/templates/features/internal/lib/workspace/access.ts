import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { user, workspaceMember as members } from "@/lib/db/schema";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export async function inviteMember(address: string, owner = false) {
  const email = z.email().max(254).parse(address.trim().toLowerCase());
  const token = randomBytes(32).toString("hex");
  const invitation = {
    inviteHash: digest(token),
    expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
  };
  const [row] = await getDb()
    .insert(members)
    .values({ email, owner, ...invitation })
    .onConflictDoUpdate({
      target: members.email,
      set: invitation,
      setWhere: and(eq(members.owner, owner), isNull(members.joinedAt)),
    })
    .returning({ email: members.email });
  if (!row) throw new Error("This account already exists.");
  // Fragments stay out of HTTP requests and server access logs.
  return `/sign-up#${token}`;
}

export async function acceptInvite(email: string, token?: string | null) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return false;
  const [accepted] = await getDb()
    .update(members)
    .set({ inviteHash: null, expiresAt: null, joinedAt: new Date() })
    .where(
      and(
        eq(members.email, email.toLowerCase()),
        eq(members.inviteHash, digest(token)),
        isNull(members.joinedAt),
        gt(members.expiresAt, new Date()),
        eq(members.suspended, false),
      ),
    )
    .returning({ email: members.email });
  return Boolean(accepted);
}

export async function activeMember(id: string) {
  const [member] = await getDb()
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      owner: members.owner,
    })
    .from(user)
    .innerJoin(members, eq(members.email, user.email))
    .where(
      and(
        eq(user.id, id),
        isNotNull(members.joinedAt),
        eq(members.suspended, false),
      ),
    );
  return member;
}
