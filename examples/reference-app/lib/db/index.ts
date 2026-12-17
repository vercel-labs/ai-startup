import "server-only";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { getEnv } from "@/lib/env";
import { neonClient } from "./neon";
import * as schema from "./schema";

// HTTP queries need no long-lived pool or connection cleanup on Vercel.
// Construct lazily so module imports do not connect during a build, and
// once per process so each request does not rebuild the client.
export type Db = NeonHttpDatabase<typeof schema>;

let db: Db | undefined;

export function getDb(): Db {
  if (!db) {
    const { DATABASE_URL } = getEnv();
    db = drizzle({ client: neonClient(DATABASE_URL), schema });
  }
  return db;
}
