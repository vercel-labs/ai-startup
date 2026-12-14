// Pure plan data shared by server code, UI, and offline tests, so nothing
// here may import "server-only" or the "@/" alias. The CLI mirrors name,
// lookupKey, and priceCents when it creates the Stripe products, and a CLI
// test greps this file for them, so every value stays a literal.
export type PlanId = "free" | "pro" | "team";
export type PaidPlanId = Exclude<PlanId, "free">;

export interface Plan {
  id: PlanId;
  name: string;
  description: string;
  priceCents: number;
  lookupKey: string | null;
  monthlyTokens: number;
  highlights: string[];
}

// `satisfies` keeps each entry's own type, so `plans[paidPlan].lookupKey` is a
// string without a runtime check while the free tier's stays null.
export const plans = {
  free: {
    id: "free",
    name: "Free",
    description: "Try the assistant on your own projects at no cost.",
    priceCents: 0,
    lookupKey: null,
    monthlyTokens: 50_000,
    highlights: [
      "50K tokens of assistant usage a month",
      "Every integration and the full dashboard",
      "No card required",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    description: "Room for daily use by one person.",
    priceCents: 499,
    lookupKey: "pro_monthly",
    monthlyTokens: 500_000,
    highlights: [
      "500K tokens of assistant usage a month",
      "Ten times the Free allowance",
      "Change or cancel any time",
    ],
  },
  team: {
    id: "team",
    name: "Team",
    description: "Enough headroom for a small team working all month.",
    priceCents: 1999,
    lookupKey: "team_monthly",
    monthlyTokens: 3_000_000,
    highlights: [
      "3M tokens of assistant usage a month",
      "Sixty times the Free allowance",
      "Prorated when switching plans",
    ],
  },
} satisfies Record<PlanId, Plan>;

export const planIds: readonly PlanId[] = ["free", "pro", "team"];
export const paidPlanIds: readonly PaidPlanId[] = ["pro", "team"];

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (planIds as string[]).includes(value);
}

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return typeof value === "string" && (paidPlanIds as string[]).includes(value);
}

export function planForLookupKey(
  key: string | null | undefined,
): PaidPlanId | null {
  if (!key) return null;
  return paidPlanIds.find((id) => plans[id].lookupKey === key) ?? null;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatPrice(plan: Plan): string {
  return usd.format(plan.priceCents / 100);
}

// One decimal at most, with a trailing ".0" dropped: "3M", "1.5M", "50K".
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`;
  if (count >= 1_000) return `${Number((count / 1_000).toFixed(1))}K`;
  return String(count);
}
