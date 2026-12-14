import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PlanPicker } from "@/components/plan-picker";
import { getAuth } from "@/lib/auth";
import { formatTokens, plans } from "@/lib/billing/plans";
import { readSubscription } from "@/lib/billing/subscription";

export const metadata: Metadata = { title: "Choose a plan" };

// The dashboard layout sends users here until they hold a subscription row,
// Free included. Anyone who already chose lands on Billing instead, where the
// picker shows their current plan.
export default async function PlansPage() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  if (await readSubscription(session.user.id)) redirect("/dashboard/billing");

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Choose a plan
        </h1>
        <p className="max-w-prose leading-7 text-muted-foreground">
          Free includes {formatTokens(plans.free.monthlyTokens)} tokens of
          assistant usage a month; upgrade any time from Billing.
        </p>
      </div>
      <PlanPicker current={null} next="/dashboard" />
    </div>
  );
}
