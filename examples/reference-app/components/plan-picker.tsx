import { CheckIcon } from "lucide-react";
import { DowngradeDialog } from "@/components/downgrade-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { choosePlan } from "@/lib/billing/actions";
import {
  formatPrice,
  formatTokens,
  type PlanId,
  planIds,
  plans,
} from "@/lib/billing/plans";

// The button label carries the whole decision: what the user is on, and what
// pressing it does. On first choice nothing is current, so every card simply
// offers itself. A plan that is scheduled to cancel is still current, but
// choosing it again clears the cancellation, so that button stays live.
function buttonLabel(
  id: PlanId,
  current: PlanId | null,
  cancelAtPeriodEnd: boolean,
) {
  if (current === null) return "Choose plan";
  if (id === current) {
    return cancelAtPeriodEnd ? `Keep ${plans[id].name}` : "Current plan";
  }
  if (current === "free") return "Upgrade";
  return `Switch to ${plans[id].name}`;
}

// Shared by /plans (first choice, no current plan) and /dashboard/billing
// (change plan). `next` is where choosePlan sends the browser once the free
// tier is chosen; paid plans leave for Stripe (Checkout for a first paid
// plan, the portal's confirmation page for a switch) and come back on their
// own.
export function PlanPicker({
  current,
  cancelAtPeriodEnd = false,
  periodEnd = null,
  next,
}: {
  current: PlanId | null;
  cancelAtPeriodEnd?: boolean;
  /** Formatted end of the paid period, shown in the downgrade confirmation. */
  periodEnd?: string | null;
  next: string;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {planIds.map((id) => {
        const plan = plans[id];
        const isCurrent = id === current;
        return (
          <Card key={id} className={isCurrent ? "ring-primary/40" : undefined}>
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
              {id === "free" && current !== null && current !== "free" ? (
                cancelAtPeriodEnd ? (
                  <Button className="w-full" variant="outline" disabled>
                    {periodEnd ? `Starts ${periodEnd}` : "Scheduled"}
                  </Button>
                ) : (
                  <DowngradeDialog
                    currentPlanName={plans[current].name}
                    periodEnd={periodEnd}
                    next={next}
                  />
                )
              ) : (
                <form action={choosePlan} className="w-full">
                  <input type="hidden" name="plan" value={id} />
                  <input type="hidden" name="next" value={next} />
                  <Button
                    type="submit"
                    className="w-full"
                    variant={isCurrent ? "outline" : "default"}
                    disabled={isCurrent && !cancelAtPeriodEnd}
                  >
                    {buttonLabel(id, current, cancelAtPeriodEnd)}
                  </Button>
                </form>
              )}
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}
