"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import {
  cancelAtPeriodEnd,
  keepPaidPlan,
  openPlanChange,
  openPortal,
  startCheckout,
} from "@/lib/billing/checkout";
import { effectivePlan, hasPaidSubscription } from "@/lib/billing/entitlement";
import { isPlanId } from "@/lib/billing/plans";
import { chooseFreePlan, readSubscription } from "@/lib/billing/subscription";
import { getEnv, returnOrigin } from "@/lib/env";

const BILLING_PATH = "/dashboard/billing";

// Every action re-reads the session instead of trusting a form field, so one
// user can never change another user's plan.
async function requireUser() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  return session.user;
}

/**
 * Form fields: `plan` (PlanId) and `next`, a dashboard path to return to.
 * Anything outside /dashboard falls back to /dashboard so the form cannot be
 * used as an open redirect.
 */
export async function choosePlan(formData: FormData): Promise<void> {
  const plan = formData.get("plan");
  if (!isPlanId(plan)) throw new Error("Unknown plan");
  const requested = formData.get("next");
  const next =
    typeof requested === "string" && requested.startsWith("/dashboard")
      ? requested
      : "/dashboard";
  const user = await requireUser();
  const record = await readSubscription(user.id);
  const paid = record !== null && hasPaidSubscription(record);

  // No row means no plan chosen yet, even though its entitlement reads as
  // free: a first choice of Free must fall through and write the row, or the
  // dashboard gate keeps sending the user back to /plans.
  if (record && plan === effectivePlan(record)) {
    // Re-choosing the current plan is a no-op, unless it is winding down:
    // choosing it again means "keep it".
    if (paid && record.cancelAtPeriodEnd) {
      await keepPaidPlan(record);
      revalidatePath(BILLING_PATH);
    }
    redirect(next);
  }

  if (plan === "free") {
    // Confirmed in the UI first. Nothing is charged, so no Stripe page.
    if (paid) await cancelAtPeriodEnd(record);
    else await chooseFreePlan(user.id);
    revalidatePath(BILLING_PATH);
    redirect(next);
  }

  // Money moves, so the decision is confirmed on Stripe's own page: Checkout
  // for a first paid plan, the portal's update confirmation for a switch.
  // Stripe returns the browser to the host it left from, where its session
  // cookie lives, provided that host is one the platform reported.
  const origin = returnOrigin((await headers()).get("origin"), getEnv());
  redirect(
    paid
      ? await openPlanChange(record, plan, origin)
      : await startCheckout(user, plan, origin),
  );
}

/** Opens the Stripe customer portal for payment methods and invoices. */
export async function manageBilling(): Promise<void> {
  const user = await requireUser();
  const record = await readSubscription(user.id);
  if (!record?.stripeCustomerId) redirect(BILLING_PATH);
  redirect(
    await openPortal(
      record,
      returnOrigin((await headers()).get("origin"), getEnv()),
    ),
  );
}
