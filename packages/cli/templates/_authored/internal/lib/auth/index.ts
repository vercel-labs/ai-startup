import "server-only";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { APIError } from "better-auth/api";
import { acceptInvite, activeMember } from "@/lib/workspace/access";
import { betterAuth } from "better-auth";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getEnv } from "@/lib/env";

function createAuth() {
  const env = getEnv();
  const auth = betterAuth({
    appName: "ai-startup",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [
      ...new Set([env.BETTER_AUTH_URL, ...env.BETTER_AUTH_TRUSTED_ORIGINS]),
    ],
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema,
      // Neon HTTP does not support interactive transactions.
      transaction: false,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    databaseHooks: {
      user: {
        create: {
          async before(account, ctx) {
            if (
              !(await acceptInvite(
                account.email,
                ctx?.headers?.get("x-workspace-invite"),
              ))
            )
              throw new APIError("FORBIDDEN", {
                message:
                  "Open a current invitation link and use the invited email address.",
              });
          },
        },
      },
      session: {
        create: {
          async before(session) {
            if (!(await activeMember(session.userId))) return false;
          },
        },
      },
    },
    session: { cookieCache: { enabled: false } },
  });
  // Check current membership even when a session predates a suspension.
  const getSession = async ({ headers }: { headers: Headers }) => {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const member = await activeMember(session.user.id);
    return member ? { ...session, member } : null;
  };
  return { handler: auth.handler, api: { getSession } };
}

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  instance ??= createAuth();
  return instance;
}
