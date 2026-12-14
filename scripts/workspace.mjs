// Only root workspace checks may build the unconfigured reference fixture.
// Direct app builds, deployments and generated projects still validate real settings.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const defaults = {
  DATABASE_URL: "postgresql://localhost:5432/fixture",
  BETTER_AUTH_SECRET: "offline-build-placeholder-at-least-32-characters",
  BETTER_AUTH_URL: "http://localhost:3000",
  STRIPE_SECRET_KEY: "sk_test_placeholder",
  STRIPE_WEBHOOK_SECRET: "whsec_placeholder",
};
const configured =
  process.env.VERCEL ||
  Object.keys(defaults).some((key) => key in process.env) ||
  [".env", ".env.local", ".env.production", ".env.production.local"].some(
    (file) => existsSync(`examples/reference-app/${file}`),
  );

if (!configured) {
  console.log("Building the reference app offline with placeholder settings.");
}
const result = spawnSync(
  process.execPath,
  ["node_modules/turbo/bin/turbo", "run", ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: configured ? process.env : { ...process.env, ...defaults },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
