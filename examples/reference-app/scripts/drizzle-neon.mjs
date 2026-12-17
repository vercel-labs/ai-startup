// Drizzle Kit loads its config synchronously. Resolve a short-lived password
// before it starts, in this process only. Keep it out of files and arguments.
import { setTimeout as wait } from "node:timers/promises";
import { neonPassword } from "../lib/db/neon.ts";
import { getEnv } from "../lib/env.ts";

const env = getEnv();
const password = neonPassword(env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL);

// A newly attached resource may take time to become visible. Retry only the
// token request, never a migration. The SDK discards failed cache entries.
async function loadPassword() {
  for (let attempt = 0; ; attempt++) {
    try {
      return await password();
    } catch (error) {
      const status = error?.status;
      const temporary =
        status === 404 ||
        status === 408 ||
        (status >= 500 && status < 600) ||
        [
          "EAI_AGAIN",
          "ETIMEDOUT",
          "ECONNRESET",
          "UND_ERR_CONNECT_TIMEOUT",
        ].includes(error?.cause?.code);
      if (temporary && attempt < 4) {
        if (attempt === 0) console.error("Waiting for the Neon connection…");
        await wait(1000 * 2 ** attempt);
        continue;
      }

      // Provider errors can carry request details. Report only a numeric
      // status and instructions for the relevant failure.
      const reason = Number.isInteger(status) ? ` (HTTP ${status})` : "";
      const next =
        status === 404
          ? "Check that Neon is connected to Development on this Vercel project."
          : status === 429
            ? "Vercel rate limited the request. Wait a minute before retrying."
            : status === 403
              ? "Check your Vercel team and access to this project's Neon integration."
              : temporary
                ? "Check your connection and retry setup in a moment."
                : "Check the Vercel project link and pull the Development environment again.";
      console.error(`Could not get a Neon token${reason}. ${next}`);
      // EX_CONFIG lets the wizard distinguish this from a failed SQL statement.
      process.exit(78);
    }
  }
}

if (password) process.env.PGPASSWORD = await loadPassword();
