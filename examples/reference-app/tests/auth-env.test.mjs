import assert from "node:assert/strict";
import { test } from "node:test";
import { envSchema } from "../lib/env.ts";

const valid = {
  DATABASE_URL: "postgresql://test:fake@db.example.test/test",
  BETTER_AUTH_SECRET: "unit-test-signing-secret-not-for-production",
  BETTER_AUTH_URL: "http://localhost:3000",
  // Billing feature; stripped from apps generated without it.
  STRIPE_SECRET_KEY: "sk_test_unit",
  STRIPE_WEBHOOK_SECRET: "whsec_unit",
};

test("authentication requires an explicit strong signing secret", () => {
  for (const BETTER_AUTH_SECRET of [undefined, "", "short", "x".repeat(31)]) {
    assert.equal(
      envSchema.safeParse({ ...valid, BETTER_AUTH_SECRET }).success,
      false,
    );
  }
  assert.equal(envSchema.safeParse(valid).success, true);
});

test("authentication requires an HTTP(S) origin", () => {
  for (const BETTER_AUTH_URL of [
    undefined,
    "",
    "not-a-url",
    "ftp://example.com",
  ]) {
    assert.equal(
      envSchema.safeParse({ ...valid, BETTER_AUTH_URL }).success,
      false,
    );
  }
  assert.equal(
    envSchema.safeParse({ ...valid, BETTER_AUTH_URL: "https://example.com" })
      .success,
    true,
  );
});
