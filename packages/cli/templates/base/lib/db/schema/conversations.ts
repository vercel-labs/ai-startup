import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth";

// Eve owns the event stream. This is the per-account index into that stream.
export const conversation = pgTable(
  "conversation",
  {
    sessionId: text("session_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("conversation_user_recent_idx").on(
      table.userId,
      table.updatedAt,
      table.sessionId,
    ),
  ],
);
