import "server-only";
import type Stripe from "stripe";
import { paidPlanIds } from "@/lib/billing/plans";
import { getStripe, priceFor } from "@/lib/billing/stripe";

// The customer portal only offers the plan changes its configuration lists,
// and a fresh Stripe account has no saved configuration at all. Rather than
// ask for one to be clicked together in the dashboard, the app owns a
// configuration tagged with this marker: found by tag, created when missing,
// and re-pointed when a lookup key moves to a new price.
const MARKER = "ai-startup-billing";

let configurationId: string | undefined;

export async function portalConfigurationId(): Promise<string> {
  if (configurationId) return configurationId;
  const stripe = getStripe();
  const prices = await Promise.all(paidPlanIds.map((plan) => priceFor(plan)));
  const products = prices.map((price) => ({
    product:
      typeof price.product === "string" ? price.product : price.product.id,
    prices: [price.id],
  }));
  const subscriptionUpdate = {
    enabled: true,
    default_allowed_updates: ["price" as const],
    products,
    proration_behavior: "create_prorations" as const,
  };

  const { data } = await stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  });
  const existing = data.find((entry) => entry.metadata?.app === MARKER);
  if (existing) {
    if (!offersExactly(existing, products)) {
      await stripe.billingPortal.configurations.update(existing.id, {
        features: { subscription_update: subscriptionUpdate },
      });
    }
    configurationId = existing.id;
    return existing.id;
  }

  const created = await stripe.billingPortal.configurations.create(
    {
      metadata: { app: MARKER },
      features: {
        customer_update: {
          enabled: true,
          allowed_updates: ["address", "email", "name"],
        },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        // Cancelling in the portal matches the app's own downgrade: the paid
        // plan runs to the end of the period, then Free applies.
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: subscriptionUpdate,
      },
    },
    // Two cold starts racing here must not leave two configurations behind.
    { idempotencyKey: `portal-configuration:${MARKER}` },
  );
  configurationId = created.id;
  return created.id;
}

function offersExactly(
  configuration: Stripe.BillingPortal.Configuration,
  products: Array<{ product: string; prices: string[] }>,
): boolean {
  const update = configuration.features.subscription_update;
  const offered = update.products ?? [];
  return (
    update.enabled &&
    offered.length === products.length &&
    products.every((wanted) =>
      offered.some(
        (entry) =>
          entry.product === wanted.product &&
          wanted.prices.every((id) => entry.prices.includes(id)),
      ),
    )
  );
}
