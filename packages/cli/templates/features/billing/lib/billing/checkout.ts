import "server-only";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { SubscriptionRecord } from "@/lib/billing/entitlement";
import type { PaidPlanId } from "@/lib/billing/plans";
import { portalConfigurationId } from "@/lib/billing/portal";
import { getStripe, priceIdFor } from "@/lib/billing/stripe";
import { ensureCustomer, syncSubscription } from "@/lib/billing/subscription";

const BILLING_PATH = "/dashboard/billing";

/** Starts Stripe Checkout for a paid plan and returns the hosted page URL. */
export async function startCheckout(
  user: { id: string; email: string; name: string },
  plan: PaidPlanId,
  origin: string,
): Promise<string> {
  const [customer, price] = await Promise.all([
    ensureCustomer(user),
    priceIdFor(plan),
  ]);
  const session = await getStripe().checkout.sessions.create(
    {
      mode: "subscription",
      customer,
      line_items: [{ price, quantity: 1 }],
      success_url: `${origin}${BILLING_PATH}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}${BILLING_PATH}`,
      // The user is recorded on both the session and the subscription it
      // creates so every later webhook can find the row without a customer
      // lookup.
      client_reference_id: user.id,
      metadata: { userId: user.id },
      subscription_data: { metadata: { userId: user.id } },
      allow_promotion_codes: true,
    },
    // Each click is its own attempt; Stripe only dedupes the SDK's retries.
    { idempotencyKey: randomUUID() },
  );
  if (!session.url) throw new Error("Stripe Checkout returned no URL");
  return session.url;
}

/**
 * Switching between paid plans happens on Stripe's hosted confirmation page,
 * which shows the proration and the next invoice and handles a failed charge
 * or 3D Secure itself. The webhook records the outcome; the return URL asks
 * the billing page to re-read the subscription so the change is visible at
 * once.
 */
export async function openPlanChange(
  record: SubscriptionRecord,
  plan: PaidPlanId,
  origin: string,
): Promise<string> {
  const subscriptionId = requireSubscriptionId(record);
  const stripe = getStripe();
  const [current, price, configuration] = await Promise.all([
    stripe.subscriptions.retrieve(subscriptionId),
    priceIdFor(plan),
    portalConfigurationId(),
  ]);
  const item = current.items.data[0];
  if (!item) throw new Error(`Subscription ${subscriptionId} has no items`);
  const session = await stripe.billingPortal.sessions.create({
    customer: requireCustomerId(record),
    configuration,
    return_url: `${origin}${BILLING_PATH}`,
    flow_data: {
      type: "subscription_update_confirm",
      subscription_update_confirm: {
        subscription: subscriptionId,
        items: [{ id: item.id, price, quantity: 1 }],
      },
      after_completion: {
        type: "redirect",
        redirect: { return_url: `${origin}${BILLING_PATH}?refresh=1` },
      },
    },
  });
  return session.url;
}

/** Downgrade to Free: the paid plan runs to the end of the period, then stops. */
export async function cancelAtPeriodEnd(
  record: SubscriptionRecord,
): Promise<void> {
  const updated = await getStripe().subscriptions.update(
    requireSubscriptionId(record),
    { cancel_at_period_end: true },
  );
  await syncSubscription(updated);
}

/** Undoes a pending downgrade before the period ends. */
export async function keepPaidPlan(record: SubscriptionRecord): Promise<void> {
  const updated = await getStripe().subscriptions.update(
    requireSubscriptionId(record),
    { cancel_at_period_end: false },
  );
  await syncSubscription(updated);
}

/** Re-reads the subscription from Stripe after a hosted page returns, ahead of the webhook. */
export async function refreshSubscription(
  record: SubscriptionRecord,
): Promise<void> {
  if (!record.stripeSubscriptionId) return;
  await syncSubscription(
    await getStripe().subscriptions.retrieve(record.stripeSubscriptionId),
  );
}

export async function openPortal(
  record: SubscriptionRecord,
  origin: string,
): Promise<string> {
  const session = await getStripe().billingPortal.sessions.create({
    customer: requireCustomerId(record),
    configuration: await portalConfigurationId(),
    return_url: `${origin}${BILLING_PATH}?refresh=1`,
  });
  return session.url;
}

/**
 * After Checkout returns: syncs the created subscription so the page reflects
 * the new plan before the webhook lands. Ignores a session that belongs to
 * another user or was not a subscription; never throws on one it cannot use.
 * Returns whether a sync happened.
 */
export async function syncCheckoutSession(
  sessionId: string,
  userId: string,
): Promise<boolean> {
  let session: Stripe.Checkout.Session;
  try {
    session = await getStripe().checkout.sessions.retrieve(sessionId, {
      expand: ["subscription"],
    });
  } catch (error) {
    // A forged or expired id is the caller's problem, not an outage; the
    // webhook remains the source of truth.
    console.error(`Checkout session ${sessionId} could not be read`, error);
    return false;
  }
  if (session.client_reference_id !== userId) return false;
  if (session.mode !== "subscription") return false;
  const subscription = session.subscription;
  if (!subscription || typeof subscription === "string") return false;
  return syncSubscription(subscription);
}

function requireSubscriptionId(record: SubscriptionRecord): string {
  if (!record.stripeSubscriptionId)
    throw new Error("No Stripe subscription for this user");
  return record.stripeSubscriptionId;
}

function requireCustomerId(record: SubscriptionRecord): string {
  if (!record.stripeCustomerId)
    throw new Error("No Stripe customer for this user");
  return record.stripeCustomerId;
}
