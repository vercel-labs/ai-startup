import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";

export async function member(owner = false) {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const current = session.member;
  if (owner && !current.owner)
    throw new Error("Insufficient workspace access.");
  return current;
}
