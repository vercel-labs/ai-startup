import "server-only";
import { z } from "zod";

export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  APP_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_URL_UNPOOLED: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
  BETTER_AUTH_TRUSTED_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin !== ""),
    )
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
  // Billing. Restricted keys (rk_) work as long as they can manage customers,
  // subscriptions, prices, Checkout, and the customer portal.
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),
});

/**
 * Turns a platform-supplied hostname into an HTTPS origin. A missing value is
 * only an error for a hostname the deployment is guaranteed to have.
 */
function platformOrigin(
  source: NodeJS.ProcessEnv,
  key: "VERCEL_URL" | "VERCEL_BRANCH_URL" | "VERCEL_PROJECT_PRODUCTION_URL",
  required: boolean,
) {
  const hostname = source[key];
  if (!hostname) {
    if (required) throw new Error(`Invalid environment variables: ${key}`);
    return undefined;
  }
  if (
    hostname.length > 253 ||
    !hostname.includes(".") ||
    !hostname
      .split(".")
      .every(
        (label) =>
          label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
      )
  ) {
    throw new Error(`Invalid environment variables: ${key}`);
  }
  return `https://${hostname}`;
}

export type Env = z.infer<typeof envSchema>;

export function getEnv(): Env {
  const source = { ...process.env };
  // Never mix an explicit database with the integration's direct URL.
  if (source.APP_DATABASE_URL) {
    source.DATABASE_URL = source.APP_DATABASE_URL;
    source.DATABASE_URL_UNPOOLED = source.APP_DATABASE_URL_UNPOOLED;
  }
  // A deployment receives its hostnames only when Vercel creates it, and it
  // answers on all of them: its own generated URL, the git branch alias, and
  // the project's production domain. Trust platform configuration, never the
  // incoming Host/Origin headers. Explicit origins remain authoritative for
  // local development and custom domains.
  if (source.VERCEL === "1") {
    const deployment = platformOrigin(source, "VERCEL_URL", true);
    const branch = platformOrigin(source, "VERCEL_BRANCH_URL", false);
    const production = platformOrigin(
      source,
      "VERCEL_PROJECT_PRODUCTION_URL",
      false,
    );
    // Production traffic arrives on the production domain; anything else is
    // reached at its own generated hostname.
    source.BETTER_AUTH_URL ??=
      (source.VERCEL_ENV === "production" ? production : undefined) ??
      deployment;
    // Every alias serves this same deployment, so a form posted from one of
    // them is not a cross-origin request.
    source.BETTER_AUTH_TRUSTED_ORIGINS = [
      source.BETTER_AUTH_TRUSTED_ORIGINS,
      deployment,
      branch,
      production,
    ]
      .filter((origin) => origin)
      .join(",");
  }
  // Local agent development can run with billing disabled.
  if (
    source.NODE_ENV === "development" &&
    source.VERCEL !== "1" &&
    (!envSchema.shape.STRIPE_SECRET_KEY.safeParse(source.STRIPE_SECRET_KEY)
      .success ||
      !envSchema.shape.STRIPE_WEBHOOK_SECRET.safeParse(
        source.STRIPE_WEBHOOK_SECRET,
      ).success)
  ) {
    return envSchema
      .omit({ STRIPE_SECRET_KEY: true, STRIPE_WEBHOOK_SECRET: true })
      .extend({
        STRIPE_SECRET_KEY: z.literal(""),
        STRIPE_WEBHOOK_SECRET: z.literal(""),
      })
      .parse({ ...source, STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "" });
  }
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const keys = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ];
    throw new Error(`Invalid environment variables: ${keys.join(", ")}`);
  }
  return result.data;
}

/**
 * The origin to send the browser back to after a hosted page (Stripe, Connect).
 * A session cookie belongs to the host it was set on, so returning a user
 * signed in on a deployment URL to the production domain lands them on
 * /sign-in. The request's own origin is used only when it is one the platform
 * reported for this deployment; anything else falls back to BETTER_AUTH_URL,
 * so a forged header can never become a redirect target.
 */
export function returnOrigin(
  requestOrigin: string | null,
  env: Pick<Env, "BETTER_AUTH_URL" | "BETTER_AUTH_TRUSTED_ORIGINS">,
): string {
  if (
    requestOrigin &&
    (requestOrigin === env.BETTER_AUTH_URL ||
      env.BETTER_AUTH_TRUSTED_ORIGINS.includes(requestOrigin))
  )
    return requestOrigin;
  return env.BETTER_AUTH_URL;
}
