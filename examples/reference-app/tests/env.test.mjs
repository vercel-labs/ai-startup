import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { envSchema, getEnv } from "../lib/env.ts";

const database = {
  DATABASE_URL: "postgresql://test:fake-password@db.example.test/test",
  BETTER_AUTH_SECRET: "unit-test-signing-key-not-for-production",
  BETTER_AUTH_URL: "http://localhost:3000",
  // Billing feature; stripped from apps generated without it.
  STRIPE_SECRET_KEY: "sk_test_unit",
  STRIPE_WEBHOOK_SECRET: "whsec_unit",
};
const original = {
  APP_URL: process.env.APP_URL,
  NODE_ENV: process.env.NODE_ENV,
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
};

beforeEach(() => {
  delete process.env.APP_URL;
  delete process.env.NODE_ENV;
  delete process.env.DATABASE_URL_UNPOOLED;
  process.env.DATABASE_URL = database.DATABASE_URL;
  process.env.BETTER_AUTH_SECRET = database.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_URL = database.BETTER_AUTH_URL;
  process.env.STRIPE_SECRET_KEY = database.STRIPE_SECRET_KEY;
  process.env.STRIPE_WEBHOOK_SECRET = database.STRIPE_WEBHOOK_SECRET;
});

afterEach(() => {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("foundation defaults coexist with required database configuration", () => {
  // An app generated without billing has no Stripe keys in its schema, so
  // they are stripped like any other undeclared value.
  const declared = Object.fromEntries(
    Object.entries(database).filter(([key]) => key in envSchema.shape),
  );
  assert.deepEqual(getEnv(), {
    ...declared,
    APP_URL: "http://localhost:3000",
    NODE_ENV: "development",
    BETTER_AUTH_TRUSTED_ORIGINS: [],
  });
});

test("accepts HTTP and HTTPS application URLs", () => {
  for (const APP_URL of ["http://localhost:3000", "https://example.com"]) {
    assert.equal(envSchema.parse({ ...database, APP_URL }).APP_URL, APP_URL);
  }
});

test("rejects empty, malformed, and non-HTTP application URLs", () => {
  for (const APP_URL of [
    "",
    "not-a-url",
    "ftp://example.com",
    "javascript:alert(1)",
  ]) {
    assert.equal(envSchema.safeParse({ ...database, APP_URL }).success, false);
  }
});

test("accepts only known Node environments", () => {
  for (const NODE_ENV of ["development", "test", "production"]) {
    assert.equal(envSchema.parse({ ...database, NODE_ENV }).NODE_ENV, NODE_ENV);
  }
  assert.equal(
    envSchema.safeParse({ ...database, NODE_ENV: "staging" }).success,
    false,
  );
});

test("strips undeclared values instead of exposing process secrets", () => {
  const result = envSchema.parse({
    ...database,
    PRIVATE_TEST_TOKEN: "not-a-real-secret",
  });
  assert.equal(Object.hasOwn(result, "PRIVATE_TEST_TOKEN"), false);
});

test("configuration errors identify keys without leaking rejected values", () => {
  process.env.APP_URL = "not-a-real-secret";
  process.env.NODE_ENV = "invalid-environment";
  assert.throws(getEnv, (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /APP_URL/);
    assert.match(error.message, /NODE_ENV/);
    assert.doesNotMatch(error.message, /not-a-real-secret|invalid-environment/);
    return true;
  });
});

test("requires a Postgres database URL, without a dummy fallback", () => {
  for (const DATABASE_URL of [
    undefined,
    "",
    "not-a-url",
    "https://example.com",
  ]) {
    assert.equal(
      envSchema.safeParse({ ...database, DATABASE_URL }).success,
      false,
    );
  }
  for (const DATABASE_URL of [
    database.DATABASE_URL,
    "postgres://test:fake@db.example.test/test",
  ]) {
    assert.equal(
      envSchema.safeParse({ ...database, DATABASE_URL }).success,
      true,
    );
  }
});

test("optional direct connection must also be a Postgres URL", () => {
  assert.equal(envSchema.safeParse(database).success, true);
  assert.equal(
    envSchema.safeParse({
      ...database,
      DATABASE_URL_UNPOOLED: database.DATABASE_URL,
    }).success,
    true,
  );
  assert.equal(
    envSchema.safeParse({
      ...database,
      DATABASE_URL_UNPOOLED: "https://example.com",
    }).success,
    false,
  );
});

test("invalid database settings do not expose credentials in errors", () => {
  process.env.DATABASE_URL = "https://user:fake-private-password@example.test";
  assert.throws(getEnv, (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /DATABASE_URL/);
    assert.doesNotMatch(
      error.message,
      /fake-private-password|example.test|https/,
    );
    return true;
  });
});
