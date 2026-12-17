import type Stripe from "stripe";
// The extension is explicit because the offline test runs this file under Node,
// which does not resolve extensionless TypeScript specifiers.
import { type PlanId, planForLookupKey, plans } from "./plans.ts";

// Pure mapping from a subscription row to what the user is entitled to. It
// runs in offline tests, so no "server-only" and no "@/" imports.
export interface SubscriptionRecord {
  userId: string;
  plan: PlanId;
  status: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

// past_due keeps access while Stripe retries the card; Stripe moves the
// subscription to canceled or unpaid itself once retries are exhausted.
export const ENTITLED_STATUSES = new Set(["active", "trialing", "past_due"]);

/** The plan whose limits apply right now: the paid plan while Stripe says it is entitled, otherwise free. */
export function effectivePlan(record: SubscriptionRecord | null): PlanId {
  if (!record || record.plan === "free") return "free";
  return ENTITLED_STATUSES.has(record.status) ? record.plan : "free";
}

/** True when the record is a live paid Stripe subscription that can be changed in place. */
export function hasPaidSubscription(
  record: SubscriptionRecord | null,
): boolean {
  return (
    record !== null &&
    record.stripeSubscriptionId !== null &&
    effectivePlan(record) !== "free"
  );
}

/** Maps a Stripe subscription to the row shape. */
export function subscriptionRecordFrom(
  subscription: Stripe.Subscription,
  userId: string,
): SubscriptionRecord {
  // One price per subscription: the plan is whichever lookup key it carries.
  const item = subscription.items.data[0];
  const customer = subscription.customer;
  return {
    userId,
    plan: planForLookupKey(item?.price.lookup_key) ?? "free",
    status: subscription.status,
    stripeCustomerId: typeof customer === "string" ? customer : customer.id,
    stripeSubscriptionId: subscription.id,
    currentPeriodEnd: item ? new Date(item.current_period_end * 1000) : null,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
  };
}

/** userId recorded on the subscription: subscription.metadata.userId, or null. */
export function userIdOf(subscription: Stripe.Subscription): string | null {
  const userId = subscription.metadata?.userId;
  return typeof userId === "string" && userId !== "" ? userId : null;
}

/** UTC start of the calendar month containing `now`. */
export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface Quota {
  plan: PlanId;
  used: number;
  limit: number;
  exceeded: boolean;
  remaining: number;
}

// Shown when a message is refused for quota and when a reply is stopped
// partway because it used up the allowance, so both read the same.
export const QUOTA_EXCEEDED_MESSAGE =
  "You’ve used all your tokens for this month. Check /dashboard/billing or wait until the first of next month (UTC).";

export function quotaFor(plan: PlanId, used: number): Quota {
  const limit = plans[plan].monthlyTokens;
  return {
    plan,
    used,
    limit,
    exceeded: used >= limit,
    remaining: Math.max(0, limit - used),
  };
}
