import { sql } from "drizzle-orm";
import {
  boolean,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const workspaceMember = pgTable(
  "workspace_member",
  {
    email: text("email").primaryKey(),
    owner: boolean("owner").default(false).notNull(),
    inviteHash: text("invite_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    suspended: boolean("suspended").default(false).notNull(),
  },
  (table) => [
    uniqueIndex("workspace_single_owner")
      .on(table.owner)
      .where(sql`${table.owner} = true`),
  ],
);
