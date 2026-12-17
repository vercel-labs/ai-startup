import assert from "node:assert/strict";
import { test } from "node:test";
import {
  databaseIssue,
  deploymentDatabaseIssue,
} from "../src/setup/database.ts";

const DATABASE_URL = "postgresql://owner@demo.neon.tech/db?sslmode=require";
const APP_DATABASE_URL = "postgresql://owner:example@other.neon.tech/db";

test("passwordless runtime and migration connections block setup without exposing URLs", () => {
  assert.match(databaseIssue({ DATABASE_URL }), /OIDC/);
  const issue = databaseIssue({
    DATABASE_URL: APP_DATABASE_URL,
    DATABASE_URL_UNPOOLED: DATABASE_URL,
  });
  assert.match(issue, /DATABASE_URL_UNPOOLED/);
  assert.doesNotMatch(issue, /owner|example|demo.neon/);
  assert.match(databaseIssue({}), /missing/);
  assert.match(databaseIssue({ DATABASE_URL: "broken" }), /valid Postgres/);
  assert.equal(
    databaseIssue({ DATABASE_URL: "postgres://localhost/dev" }),
    undefined,
  );
});

test("explicit override isolates the app from both integration URLs", () => {
  const env = {
    DATABASE_URL,
    DATABASE_URL_UNPOOLED: DATABASE_URL,
    APP_DATABASE_URL,
  };
  assert.equal(databaseIssue(env), undefined);
  assert.equal(
    deploymentDatabaseIssue(env, ["APP_DATABASE_URL"], "preview"),
    undefined,
  );
  assert.match(
    deploymentDatabaseIssue(env, ["DATABASE_URL"], "production"),
    /APP_DATABASE_URL.*production/,
  );
});

test("only accepts a password-enabled connection or a blank response", async () => {
  const { neonConnectionProblem } = await import("../src/setup/database.ts");
  for (const value of [
    DATABASE_URL,
    "invalid",
    "https://abc:example@demo.neon.tech",
    "postgres://a:b@demo.neon.tech.example.org/db",
    `${APP_DATABASE_URL}\nOTHER=x`,
  ])
    assert.match(neonConnectionProblem(value), /Neon Postgres/);
  assert.equal(neonConnectionProblem(APP_DATABASE_URL), undefined);
  assert.equal(neonConnectionProblem(""), undefined);
});

test("a linked Vercel project can use passwordless Neon URLs for runtime and migrations", () => {
  const env = {
    DATABASE_URL,
    DATABASE_URL_UNPOOLED: DATABASE_URL,
    VERCEL_OIDC_TOKEN: "offline-test-only",
  };
  assert.equal(databaseIssue(env), undefined);
  assert.match(databaseIssue(env, false), /older app/);
  assert.match(databaseIssue({ DATABASE_URL }), /Pull the Development/);
  assert.equal(
    deploymentDatabaseIssue(env, ["DATABASE_URL"], "preview"),
    undefined,
  );
});

test("the migration URL must belong to the runtime Neon database", () => {
  const env = {
    DATABASE_URL:
      "postgres://user:pass@ep-demo-pooler.us-east-1.aws.neon.tech/app",
    DATABASE_URL_UNPOOLED:
      "postgres://user:pass@ep-demo.us-east-1.aws.neon.tech/app",
  };
  assert.equal(databaseIssue(env), undefined);
  for (const value of [
    env.DATABASE_URL_UNPOOLED.replace("ep-demo", "ep-other"),
    env.DATABASE_URL_UNPOOLED.replace("/app", "/other"),
  ]) {
    assert.match(
      databaseIssue({ ...env, DATABASE_URL_UNPOOLED: value }),
      /same development database/,
    );
  }
});
