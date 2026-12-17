import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { getEnv, returnOrigin } from "../lib/env.ts";

const keys = [
  "NODE_ENV",
  "APP_URL",
  "APP_DATABASE_URL",
  "APP_DATABASE_URL_UNPOOLED",
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_TRUSTED_ORIGINS",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
];
let original;
beforeEach(() => {
  original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.DATABASE_URL = "postgresql://fake:fake@db.example.test/test";
  process.env.BETTER_AUTH_SECRET =
    "offline-deployment-test-secret-not-for-production";
  // Billing feature; stripped from apps generated without it.
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit";
});
afterEach(() => {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("Vercel deployments use their trusted generated HTTPS hostname", () => {
  process.env.VERCEL = "1";
  process.env.VERCEL_URL = "reference-preview.example.com";
  const env = getEnv();
  assert.equal(env.BETTER_AUTH_URL, "https://reference-preview.example.com");
  assert.equal(Object.hasOwn(env, "VERCEL_URL"), false);
});

test("production traffic is canonicalized to the production domain", () => {
  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "production";
  process.env.VERCEL_URL = "reference-h7sn1d.example.com";
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "reference.example.com";
  const env = getEnv();
  assert.equal(env.BETTER_AUTH_URL, "https://reference.example.com");
});

test("every hostname the platform routes to a deployment is trusted", () => {
  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "reference-h7sn1d.example.com";
  process.env.VERCEL_BRANCH_URL = "reference-git-main.example.com";
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "reference.example.com";
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = "https://app.example.test";
  const env = getEnv();
  assert.equal(env.BETTER_AUTH_URL, "https://reference-h7sn1d.example.com");
  assert.deepEqual(env.BETTER_AUTH_TRUSTED_ORIGINS, [
    "https://app.example.test",
    "https://reference-h7sn1d.example.com",
    "https://reference-git-main.example.com",
    "https://reference.example.com",
  ]);
});

test("absent aliases are not an error and add no origins", () => {
  process.env.VERCEL = "1";
  process.env.VERCEL_URL = "reference-h7sn1d.example.com";
  assert.deepEqual(getEnv().BETTER_AUTH_TRUSTED_ORIGINS, [
    "https://reference-h7sn1d.example.com",
  ]);
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  delete process.env.VERCEL;
  assert.deepEqual(getEnv().BETTER_AUTH_TRUSTED_ORIGINS, []);
});

test("explicit local or custom auth origins remain authoritative", () => {
  process.env.VERCEL = "1";
  process.env.VERCEL_URL = "unused-preview.example.test";
  for (const origin of ["http://localhost:3000", "https://app.example.test"]) {
    process.env.BETTER_AUTH_URL = origin;
    assert.equal(getEnv().BETTER_AUTH_URL, origin);
  }
  process.env.BETTER_AUTH_URL = "";
  assert.throws(getEnv, /BETTER_AUTH_URL/);
});

test("a hostname alone never enables hosted-origin fallback locally", () => {
  process.env.VERCEL_URL = "untrusted.example.test";
  for (const value of [undefined, "0", "true"]) {
    if (value === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = value;
    assert.throws(getEnv, /BETTER_AUTH_URL/);
  }
});

test("invalid platform hostnames fail without echoing rejected values", () => {
  process.env.VERCEL = "1";
  for (const value of [
    undefined,
    "",
    "localhost",
    "https://preview.example.test",
    "preview.example.test:443",
    "user:secret@preview.example.test",
    "preview.example.test/path",
    "preview.example.test?secret=value",
    ".example.test",
    "a..example.test",
    "-bad.example.test",
    "preview.example.test\n",
    `${"a".repeat(64)}.example.test`,
  ]) {
    if (value === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = value;
    assert.throws(getEnv, (error) => {
      assert.equal(error.message, "Invalid environment variables: VERCEL_URL");
      return true;
    });
  }
});

test("a malformed alias is reported under its own key", () => {
  process.env.VERCEL = "1";
  process.env.VERCEL_URL = "reference-h7sn1d.example.com";
  for (const key of ["VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"]) {
    process.env[key] = "https://alias.example.test/path";
    assert.throws(getEnv, (error) => {
      assert.equal(error.message, `Invalid environment variables: ${key}`);
      return true;
    });
    delete process.env[key];
  }
});

test("configured trusted origins must be HTTP(S) origins", () => {
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  for (const value of ["not-a-url", "ftp://example.test", "https://a, nope"]) {
    process.env.BETTER_AUTH_TRUSTED_ORIGINS = value;
    assert.throws(getEnv, /BETTER_AUTH_TRUSTED_ORIGINS/);
  }
});

test("hosted pages return to the signed-in host only when the platform reported it", () => {
  // Signed in on the deployment URL of a production deployment: Stripe must
  // come back there, where the session cookie is, not to the production domain.
  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "production";
  process.env.VERCEL_URL = "reference-h7sn1d.example.com";
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "reference.example.com";
  const env = getEnv();
  for (const origin of [
    "https://reference-h7sn1d.example.com",
    "https://reference.example.com",
  ]) {
    assert.equal(returnOrigin(origin, env), origin);
  }
  for (const origin of [
    null,
    "",
    "https://attacker.example.test",
    "http://reference.example.com",
    "https://reference.example.com.attacker.example.test",
  ]) {
    assert.equal(returnOrigin(origin, env), "https://reference.example.com");
  }
});

test("database overrides keep schema tooling on the selected branch", () => {
  process.env.BETTER_AUTH_URL = "https://demo.example.com";
  process.env.DATABASE_URL_UNPOOLED = "postgres://owner@old.neon.tech/db";
  process.env.APP_DATABASE_URL = "postgres://owner:test@new.neon.tech/db";
  assert.equal(getEnv().DATABASE_URL, process.env.APP_DATABASE_URL);
  assert.equal(getEnv().DATABASE_URL_UNPOOLED, undefined);
  process.env.APP_DATABASE_URL_UNPOOLED =
    "postgres://owner:test@direct.neon.tech/db";
  assert.equal(
    getEnv().DATABASE_URL_UNPOOLED,
    process.env.APP_DATABASE_URL_UNPOOLED,
  );
});

test("only passwordless Neon connections use a lazy integration password", async () => {
  const { neonPassword } = await import("../lib/db/neon.ts");
  const base = "postgres://owner@ep-example.us-east-1.aws.neon.tech/app";
  assert.equal(typeof neonPassword(`${base}?sslmode=require`), "function");
  assert.equal(
    neonPassword("postgres://user:example@db.neon.tech/app"),
    undefined,
  );
  assert.equal(neonPassword("postgres://localhost/app"), undefined);
  assert.equal(
    neonPassword("postgres://user@db.neon.tech.example.com/app"),
    undefined,
  );
  assert.throws(
    () => neonPassword(`${base}?host=other.example`),
    /Vercel Neon/,
  );
});
