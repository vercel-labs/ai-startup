// The Stripe side of the billing feature: the paid tiers the setup walkthrough
// creates and the commands it runs to create them. `name`, `lookupKey`, and
// `unitAmount` mirror `lib/billing/plans.ts` in the template, which resolves
// each tier's Stripe price by lookup key at runtime; a test greps that file so
// the two cannot drift apart.
//
// Shared by the walkthrough that runs the commands and the SETUP.md that
// records them, so the documented command is the one that ran.

export interface PaidTier {
  id: "pro" | "team";
  name: string;
  /** Stripe price lookup key the app resolves at runtime. */
  lookupKey: string;
  /** Monthly price in USD cents. */
  unitAmount: number;
  description: string;
}

export const paidTiers: readonly PaidTier[] = [
  {
    id: "pro",
    name: "Pro",
    lookupKey: "pro_monthly",
    unitAmount: 499,
    description: "Pro plan: 500K assistant tokens a month.",
  },
  {
    id: "team",
    name: "Team",
    lookupKey: "team_monthly",
    unitAmount: 1999,
    description: "Team plan: 3M assistant tokens a month.",
  },
];

/**
 * Events the generated webhook route handles. Mirrors `WEBHOOK_EVENTS` in the
 * template's `lib/billing/stripe.ts`; an endpoint subscribed to fewer events
 * silently misses plan changes, one subscribed to more wakes the route for
 * nothing.
 */
export const WEBHOOK_EVENTS: readonly string[] = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
];

/** Pinned so webhook payloads match the types the app's stripe-node version was built against. */
export const STRIPE_API_VERSION = "2026-11-18.endive";

/** Where the generated app receives Stripe events. */
export const WEBHOOK_PATH = "/api/billing/webhook";

export function priceLookupArgv(tier: PaidTier): string[] {
  // `--active` is a boolean flag: `--active true` leaves `true` as a stray
  // positional and the CLI refuses the command.
  return [
    "prices",
    "list",
    "--lookup-keys",
    tier.lookupKey,
    "--active=true",
    "--limit",
    "1",
  ];
}

export function productCreateArgv(tier: PaidTier): string[] {
  return [
    "products",
    "create",
    "--name",
    tier.name,
    "--description",
    tier.description,
  ];
}

export function priceCreateArgv(tier: PaidTier, productId: string): string[] {
  return [
    "prices",
    "create",
    "--product",
    productId,
    "--unit-amount",
    String(tier.unitAmount),
    "--currency",
    "usd",
    "--recurring.interval",
    "month",
    "--lookup-key",
    tier.lookupKey,
  ];
}

export function webhookEndpointArgv(url: string): string[] {
  return [
    "webhook_endpoints",
    "create",
    "--url",
    url,
    "--api-version",
    STRIPE_API_VERSION,
    "--description",
    "ai-startup billing",
    ...WEBHOOK_EVENTS.flatMap((event) => ["--enabled-events", event]),
  ];
}

/** Prints the local forwarding secret and exits; the long-running form is `stripe listen --forward-to`. */
export const listenSecretArgv = ["listen", "--print-secret"];

export function listenForwardArgv(port = 3000): string[] {
  return ["listen", "--forward-to", `localhost:${port}${WEBHOOK_PATH}`];
}
