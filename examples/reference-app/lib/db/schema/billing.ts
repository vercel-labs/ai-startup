import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

// One row per user, created when they pick a plan (Free included), so its
// absence is what sends a signed-in user to /plans. Stripe fields stay null
// on the free tier. Column meanings are in lib/billing/entitlement.ts.
export const subscription = pgTable("subscription", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  plan: text("plan").notNull(),
  status: text("status").notNull(),
  stripeCustomerId: text("stripe_customer_id").unique(),
  stripeSubscriptionId: text("stripe_subscription_id").unique(),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

// One row per metered model or tool call. A model call's row is written
// before the call is sent, holding the most it can cost, and replaced by the
// provider's usage when the call finishes; a call cut off by Stop keeps it.
// Keys never change for the same call (a hash of the request, or the
// stream position of eve's usage event), so a retry or redelivery lands on
// its own row instead of counting twice. The index serves the monthly sum.
export const agentUsage = pgTable(
  "agent_usage",
  {
    sessionId: text("session_id").notNull(),
    usageKey: text("usage_key").notNull(),
    // The turn that spent it, when eve attributes one; kept for reporting.
    turnId: text("turn_id"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    // False while a model call's row still holds its reservation.
    settled: boolean("settled").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.sessionId, table.usageKey],
    }),
    index("agent_usage_user_created_idx").on(table.userId, table.createdAt),
  ],
);
