import { AlertCircleIcon } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PlanPicker } from "@/components/plan-picker";
import { SiteHeader } from "@/components/site-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { getAuth } from "@/lib/auth";
import { manageBilling } from "@/lib/billing/actions";
import {
  refreshSubscription,
  syncCheckoutSession,
} from "@/lib/billing/checkout";
import { effectivePlan } from "@/lib/billing/entitlement";
import { formatPrice, formatTokens, plans } from "@/lib/billing/plans";
import { readSubscription } from "@/lib/billing/subscription";
import { readQuota } from "@/lib/billing/usage";

export const metadata: Metadata = { title: "Billing" };

const PATH = "/dashboard/billing";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export default async function Page(props: PageProps<"/dashboard/billing">) {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const userId = session.user.id;

  // Checkout returns here with its session id, and Stripe's hosted plan-change
  // and portal pages return with `refresh`. Pulling the subscription now,
  // instead of waiting on the webhook, means the page already shows the new
  // state on this first render; the redirect drops the query so a reload or a
  // shared link never replays the sync.
  const { session_id: sessionId, refresh } = await props.searchParams;
  if (typeof sessionId === "string") {
    await syncCheckoutSession(sessionId, userId);
    redirect(PATH);
  }
  if (refresh !== undefined) {
    const current = await readSubscription(userId);
    if (current) await refreshSubscription(current);
    redirect(PATH);
  }

  const record = await readSubscription(userId);
  const quota = await readQuota(userId);
  const current = effectivePlan(record);
  const plan = plans[current];
  const cancelAtPeriodEnd = record?.cancelAtPeriodEnd ?? false;
  // Stripe statuses are snake case ("past_due"); show them as plain words.
  const status = (record?.status ?? "active")
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
  const periodEnd = record?.currentPeriodEnd
    ? dateFormat.format(record.currentPeriodEnd)
    : null;

  return (
    <>
      <SiteHeader title="Billing" />
      <div className="@container/billing flex h-[calc(100svh-var(--header-height))] min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-4 md:h-[calc(100svh-var(--header-height)-1rem)] md:gap-6 md:p-6">
        <div className="grid gap-4 @3xl/billing:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Current plan</CardTitle>
              <CardDescription>
                {formatPrice(plan)}/month · {formatTokens(plan.monthlyTokens)}{" "}
                tokens a month
              </CardDescription>
              <CardAction>
                <Badge variant={cancelAtPeriodEnd ? "outline" : "default"}>
                  {status}
                </Badge>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className="text-2xl font-semibold tracking-tight">
                {plan.name}
              </p>
              {periodEnd && cancelAtPeriodEnd ? (
                <p className="text-sm text-muted-foreground">
                  Ends on {periodEnd}, then Free
                </p>
              ) : periodEnd && current !== "free" ? (
                <p className="text-sm text-muted-foreground">
                  Renews on {periodEnd}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Usage this month</CardTitle>
              <CardDescription>
                Input and output tokens, reset on the first of each month (UTC).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Progress
                value={Math.min(100, (quota.used / quota.limit) * 100)}
                aria-label="Tokens used this month"
              />
              <p className="text-sm">
                <span className="font-medium">{formatTokens(quota.used)}</span>{" "}
                <span className="text-muted-foreground">
                  of {formatTokens(quota.limit)} tokens
                </span>
              </p>
              {quota.exceeded && (
                <Alert variant="destructive">
                  <AlertCircleIcon />
                  <AlertTitle>Monthly limit reached</AlertTitle>
                  <AlertDescription>
                    The assistant is paused until the month resets or you move
                    to a plan with more tokens.
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>
        </div>

        <section aria-labelledby="plans-heading" className="space-y-4">
          <h2 id="plans-heading" className="text-base font-medium">
            Change plan
          </h2>
          <PlanPicker
            current={current}
            cancelAtPeriodEnd={cancelAtPeriodEnd}
            periodEnd={periodEnd}
            next={PATH}
          />
        </section>

        {record?.stripeCustomerId && (
          <form action={manageBilling} className="flex flex-col gap-2">
            <div>
              <Button type="submit" variant="outline">
                Manage payment & invoices
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              Opens the Stripe customer portal.
            </p>
          </form>
        )}
      </div>
    </>
  );
}
