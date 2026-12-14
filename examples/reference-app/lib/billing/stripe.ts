import "server-only";
import Stripe from "stripe";
import { type PaidPlanId, plans } from "@/lib/billing/plans";
import { getEnv } from "@/lib/env";

// Constructed lazily so importing this module never reads the secret during
// a build, and once per process so requests share the client's retry state.
let stripe: Stripe | undefined;

export function getStripe(): Stripe {
  if (!stripe) {
    stripe = new Stripe(getEnv().STRIPE_SECRET_KEY, {
      apiVersion: "2026-11-18.endive",
      appInfo: { name: "ai-startup" },
      maxNetworkRetries: 2,
    });
  }
  return stripe;
}

// Prices are looked up by key rather than pinned by ID so the same code runs
// against any Stripe account the CLI has set up. A price never changes its key,
// so the answer is cached for the life of the process.
const prices = new Map<PaidPlanId, Stripe.Price>();

export async function priceFor(plan: PaidPlanId): Promise<Stripe.Price> {
  const cached = prices.get(plan);
  if (cached) return cached;
  const key = plans[plan].lookupKey;
  const { data } = await getStripe().prices.list({
    lookup_keys: [key],
    active: true,
    limit: 1,
  });
  const price = data[0];
  if (!price) {
    throw new Error(
      `No active Stripe price has lookup key "${key}". Run \`npx ai-startup setup\` to create it.`,
    );
  }
  prices.set(plan, price);
  return price;
}

export async function priceIdFor(plan: PaidPlanId): Promise<string> {
  return (await priceFor(plan)).id;
}

/** Event types the webhook route handles. Mirrored in the CLI's webhook_endpoints create step. */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
] as const;
