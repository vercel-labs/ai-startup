import { ArrowRightIcon, CheckIcon } from "lucide-react";
import Link from "next/link";
import { formatPrice, formatTokens, planIds, plans } from "@/lib/billing/plans";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./ui/card";

// Reads only the plan table, never the request or the database, so the pages
// that show it keep prerendering to a static shell. Every card sends new
// visitors to sign-up; the real plan choice happens on /plans after that.
export function PricingSection() {
  return (
    <section aria-labelledby="pricing-heading">
      <div className="mx-auto max-w-5xl space-y-8 px-5 py-14 sm:px-6 md:py-24">
        <div className="space-y-3">
          <h2
            id="pricing-heading"
            className="text-2xl font-semibold tracking-tight"
          >
            Plans and pricing
          </h2>
          <p className="text-muted-foreground">
            Start free and choose a higher monthly token allowance as you need
            it.
          </p>
        </div>
        <PlanCards />
        <div className="flex justify-center">
          <Button asChild variant="outline">
            <Link href="/pricing">
              Compare plans <ArrowRightIcon aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

export function PlanCards() {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {planIds.map((id) => {
        const plan = plans[id];
        return (
          <Card key={id}>
            <CardHeader>
              <CardTitle>{plan.name}</CardTitle>
              <CardDescription>{plan.description}</CardDescription>
              {id === "pro" && (
                <CardAction>
                  <Badge>Popular</Badge>
                </CardAction>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="flex items-baseline gap-1">
                <span className="text-3xl font-semibold tracking-tight">
                  {formatPrice(plan)}
                </span>
                <span className="text-sm text-muted-foreground">/month</span>
              </p>
              <p className="text-sm text-muted-foreground">
                {formatTokens(plan.monthlyTokens)} tokens / month
              </p>
              <ul className="space-y-2 text-sm">
                {plan.highlights.map((highlight) => (
                  <li key={highlight} className="flex gap-2">
                    <CheckIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    />
                    {highlight}
                  </li>
                ))}
              </ul>
            </CardContent>
            <CardFooter className="mt-auto">
              <Button
                asChild
                className="w-full"
                variant={id === "pro" ? "default" : "outline"}
              >
                <Link href="/sign-up">
                  {plan.priceCents === 0 ? "Get started" : `Start ${plan.name}`}
                  <ArrowRightIcon aria-hidden="true" />
                </Link>
              </Button>
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}
