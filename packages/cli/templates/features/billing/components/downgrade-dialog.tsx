"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { choosePlan } from "@/lib/billing/actions";
import { formatTokens, plans } from "@/lib/billing/plans";

// Leaving a paid plan is the one plan change that never visits Stripe, so the
// consequences are spelled out here before the form posts. Nothing is charged
// or refunded: the paid plan runs to the end of the period already paid for.
export function DowngradeDialog({
  currentPlanName,
  periodEnd,
  next,
}: {
  currentPlanName: string;
  /** Formatted date the paid period ends, when Stripe has told us. */
  periodEnd: string | null;
  next: string;
}) {
  const free = plans.free;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button className="w-full">Downgrade to Free</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Downgrade to Free?</AlertDialogTitle>
          <AlertDialogDescription>
            {periodEnd
              ? `${currentPlanName} stays active until ${periodEnd}, which you have already paid for. `
              : `${currentPlanName} stays active until the end of the current billing period. `}
            After that, no further charges are made and the Free limits apply:{" "}
            {formatTokens(free.monthlyTokens)} assistant tokens a month. Usage
            beyond that pauses the assistant until the next month. You can
            change your mind any time before then by choosing {currentPlanName}{" "}
            again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep {currentPlanName}</AlertDialogCancel>
          <form action={choosePlan}>
            <input type="hidden" name="plan" value="free" />
            <input type="hidden" name="next" value={next} />
            <AlertDialogAction type="submit" variant="destructive">
              Downgrade at period end
            </AlertDialogAction>
          </form>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
