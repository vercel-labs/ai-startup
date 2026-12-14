import type Stripe from "stripe";
import { getStripe } from "@/lib/billing/stripe";
import { syncSubscription } from "@/lib/billing/subscription";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

// Stripe is the source of truth for paid plans; this route mirrors it into the
// subscription table. The payload only names the subscription: the row is
// written from a fresh retrieve so an out-of-order delivery cannot overwrite
// newer state with an older snapshot.
export async function POST(request: Request) {
  const payload = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) return Response.json({ ok: false }, { status: 400 });
  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      payload,
      signature,
      getEnv().STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }

  const subscriptionId = subscriptionIdOf(event);
  if (subscriptionId) {
    let subscription: Stripe.Subscription;
    try {
      subscription = await stripe.subscriptions.retrieve(subscriptionId);
    } catch (error) {
      // Stripe retries a non-2xx, which is what a transient API failure needs.
      console.error(`Stripe event ${event.id}: retrieve failed`, error);
      return Response.json({ ok: false }, { status: 500 });
    }
    // An unresolvable user is logged by syncSubscription; acknowledging it
    // stops Stripe from retrying an event that can never succeed.
    await syncSubscription(subscription);
  }
  return Response.json({ received: true }, NO_STORE);
}

// The subscription an event concerns, or null for events this app ignores.
function subscriptionIdOf(event: Stripe.Event): string | null {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode !== "subscription") return null;
      return idOf(session.subscription);
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return event.data.object.id;
    case "invoice.paid":
    case "invoice.payment_failed":
      return idOf(event.data.object.parent?.subscription_details?.subscription);
    default:
      return null;
  }
}

function idOf(
  value: string | { id: string } | null | undefined,
): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}
