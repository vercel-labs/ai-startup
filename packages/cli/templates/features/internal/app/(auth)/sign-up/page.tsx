import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getAuth } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Sign up",
  description: "Create your workspace account.",
};

export default async function SignUpPage() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (session) redirect("/dashboard/agent");
  return <AuthForm inviteOnly mode="sign-up" />;
}
