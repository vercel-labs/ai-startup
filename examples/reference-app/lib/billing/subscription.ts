import "server-only";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import {
  type SubscriptionRecord,
  subscriptionRecordFrom,
  userIdOf,
} from "@/lib/billing/entitlement";
import type { PlanId } from "@/lib/billing/plans";
import { getStripe } from "@/lib/billing/stripe";
import { getDb } from "@/lib/db";
import { subscription } from "@/lib/db/schema/billing";

export async function readSubscription(
  userId: string,
): Promise<SubscriptionRecord | null> {
  const rows = await getDb()
    .select({
      userId: subscription.userId,
      plan: subscription.plan,
      status: subscription.status,
      stripeCustomerId: subscription.stripeCustomerId,
      stripeSubscriptionId: subscription.stripeSubscriptionId,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    })
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  // The plan column is plain text; this module only ever writes PlanId values.
  return { ...row, plan: row.plan as PlanId };
}

/** Inserts the free row if the user has none; never downgrades an existing row. */
export async function chooseFreePlan(userId: string): Promise<void> {
  await getDb()
    .insert(subscription)
    .values({ userId, plan: "free", status: "active" })
    .onConflictDoNothing({ target: subscription.userId });
}

/**
 * Upserts from a Stripe subscription. Resolves the user from metadata.userId,
 * else from the row whose stripeCustomerId matches; returns false (and logs)
 * when neither resolves.
 */
export async function syncSubscription(
  stripeSubscription: Stripe.Subscription,
): Promise<boolean> {
  const customer = stripeSubscription.customer;
  const customerId = typeof customer === "string" ? customer : customer.id;
  const userId =
    userIdOf(stripeSubscription) ?? (await userIdForCustomer(customerId));
  if (!userId) {
    console.error(
      `Stripe subscription ${stripeSubscription.id} for customer ${customerId} matches no user`,
    );
    return false;
  }
  const record = subscriptionRecordFrom(stripeSubscription, userId);
  await getDb()
    .insert(subscription)
    .values(record)
    .onConflictDoUpdate({
      target: subscription.userId,
      set: {
        plan: record.plan,
        status: record.status,
        stripeCustomerId: record.stripeCustomerId,
        stripeSubscriptionId: record.stripeSubscriptionId,
        currentPeriodEnd: record.currentPeriodEnd,
        cancelAtPeriodEnd: record.cancelAtPeriodEnd,
      },
    });
  return true;
}

async function userIdForCustomer(customerId: string): Promise<string | null> {
  const rows = await getDb()
    .select({ userId: subscription.userId })
    .from(subscription)
    .where(eq(subscription.stripeCustomerId, customerId))
    .limit(1);
  return rows[0]?.userId ?? null;
}

/**
 * Returns the user's Stripe customer id, creating the customer (metadata.userId,
 * email, name) and the free row when missing.
 */
export async function ensureCustomer(user: {
  id: string;
  email: string;
  name: string;
}): Promise<string> {
  const existing = await readSubscription(user.id);
  if (existing?.stripeCustomerId) return existing.stripeCustomerId;
  const customer = await getStripe().customers.create(
    { email: user.email, name: user.name, metadata: { userId: user.id } },
    // Retrying the same call must not leave a second customer behind.
    { idempotencyKey: `customer:${user.id}` },
  );
  // The row may not exist yet (first visit to /plans goes straight to
  // Checkout), so this is an upsert that only ever fills in the customer id.
  await getDb()
    .insert(subscription)
    .values({
      userId: user.id,
      plan: "free",
      status: "active",
      stripeCustomerId: customer.id,
    })
    .onConflictDoUpdate({
      target: subscription.userId,
      set: { stripeCustomerId: customer.id },
    });
  return customer.id;
}
