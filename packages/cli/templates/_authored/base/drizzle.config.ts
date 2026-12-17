import { defineConfig } from "drizzle-kit";
import { getEnv } from "./lib/env";

const env = getEnv();

export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url: env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL,
  },
  schemaFilter: ["public"],
  // Only manage application-owned tables; features add theirs at the anchor.
  tablesFilter: [
    "projects",
    "conversation",
    "user",
    "session",
    "account",
    "verification",
    // ai-startup:begin db-tables
    // ai-startup:end db-tables
  ],
  // The setup walkthrough already asked before running push, so ordinary
  // statements apply without a second "No, abort" prompt. Data-loss
  // statements (drops, truncates) still stop and ask.
  strict: false,
  verbose: true,
});
