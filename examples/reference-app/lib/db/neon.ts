import { neon } from "@neondatabase/serverless";
import { getIntegrationToken } from "@vercel/integrations";

// Password-bearing URLs keep their own credentials. Only allow the Vercel
// integration token on direct Neon hosts, never a host override in the query.
export function neonPassword(connection: string) {
  const url = URL.parse(connection);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname.toLowerCase().endsWith(".neon.tech") ||
    url.password
  )
    return;
  if (
    !url.username ||
    (url.port && url.port !== "5432") ||
    [...url.searchParams.keys()].some(
      (key) => !["sslmode", "channel_binding"].includes(key),
    )
  )
    throw new Error(
      "Use the passwordless connection URL supplied by Vercel Neon.",
    );
  // The SDK caches and refreshes short-lived tokens. Resolve on query, even
  // when Drizzle reuses the same client for the life of a server process.
  return () => getIntegrationToken("neon");
}

export function neonClient(connection: string) {
  const password = neonPassword(connection);
  return password ? neon(connection, { password }) : neon(connection);
}
