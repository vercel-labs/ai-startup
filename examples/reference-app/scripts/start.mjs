import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Local lifecycle only. Vercel starts the withEve Build Output services itself.
// EVE gets react-server conditions; Next's client/runtime must not inherit them.
const dev = process.argv[2] === "--dev";
const nextArgs = process.argv.slice(dev ? 3 : 2);
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
process.chdir(root);
try {
  process.loadEnvFile(".env.local");
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
    throw new Error("Unable to load local environment");
}
const children = [];
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const { child } of children)
    if (child.exitCode === null) child.kill("SIGTERM");
  const force = setTimeout(() => {
    for (const { child } of children)
      if (child.exitCode === null) child.kill("SIGKILL");
  }, 3_000);
  force.unref();
  await Promise.all(children.map(({ exit }) => exit));
  clearTimeout(force);
  process.exitCode = code;
}
process.once("SIGTERM", () => void stop(0));
process.once("SIGINT", () => void stop(0));

function launch(args, env) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exit = once(child, "exit").catch(() => {});
  children.push({ child, exit });
  child.on("error", () => {
    console.error("Local application process could not start");
    void stop(1);
  });
  child.on("exit", (code) => {
    if (!stopping) {
      console.error("Local application process stopped");
      void stop(code || 1);
    }
  });
  return child;
}

try {
  let target;
  if (!dev) {
    const manifest = JSON.parse(
      await readFile(".next/routes-manifest.json", "utf8"),
    );
    const rewrite = manifest.rewrites?.beforeFiles?.find(
      (rule) => rule.source === "/eve/v1/:path+",
    );
    if (!rewrite)
      throw new Error("Missing local EVE rewrite; build the application first");
    target = new URL(rewrite.destination);
    if (
      target.protocol !== "http:" ||
      target.hostname !== "127.0.0.1" ||
      !target.port ||
      target.username ||
      target.password
    ) {
      throw new Error("Local launcher requires a loopback EVE rewrite");
    }
    await access(".output/server/index.mjs");
  }
  const eve = dev
    ? launch(
        [
          "--conditions=react-server",
          fileURLToPath(
            new URL("../node_modules/eve/bin/eve.js", import.meta.url),
          ),
          "dev",
          "--no-ui",
          "--host",
          "127.0.0.1",
          "--port",
          "0",
        ],
        { NODE_ENV: "development", EVE_TELEMETRY_DISABLED: "1" },
      )
    : launch([".output/server/index.mjs"], {
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        NITRO_HOST: "127.0.0.1",
        PORT: target.port,
        NITRO_PORT: target.port,
        EVE_TELEMETRY_DISABLED: "1",
      });
  let eveOutput = "";
  // Never dump runtime logs: provider/driver errors can contain credentials.
  const collect = (chunk) => {
    eveOutput = (eveOutput + chunk).slice(-8_192);
    if (
      process.env.AGENT_TEST_DIAGNOSTICS === "1" &&
      chunk.toString().includes("session-create request failed")
    ) {
      const signatures = [
        "TypeError",
        "ReferenceError",
        "ENOENT",
        "ECONNREFUSED",
        "not a function",
        "not implemented",
        "manifest",
        "workflow",
        "sandbox",
        "undefined",
      ];
      const frames = [...eveOutput.matchAll(/\bat ([A-Za-z_$][\w.$]*)/g)]
        .map((match) => match[1])
        .slice(0, 12);
      console.error(
        `AGENT_DIAGNOSTIC ${JSON.stringify({ signatures: signatures.filter((value) => eveOutput.includes(value)), frames })}`,
      );
    }
    if (dev) {
      const match = eveOutput.match(/http:\/\/127\.0\.0\.1:([1-9]\d*)/);
      if (match) target = new URL(match[0]);
    }
  };
  eve.stdout.on("data", collect);
  eve.stderr.on("data", collect);
  for (
    let i = 0;
    i < 300 &&
    !stopping &&
    (dev ? !target : !eveOutput.includes("Listening on"));
    i++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (stopping) throw new Error("Agent runtime failed to start");
  if (!target || (!dev && !eveOutput.includes("Listening on")))
    throw new Error("Agent runtime readiness timed out");
  const health = await fetch(`${target.origin}/eve/v1/health`, {
    signal: AbortSignal.timeout(5_000),
  });
  if (!health.ok || (await health.json()).status !== "ready")
    throw new Error("Agent runtime health check failed");
  console.log("Local agent runtime ready");
  const next = launch(
    [require.resolve("next/dist/bin/next"), dev ? "dev" : "start", ...nextArgs],
    {
      NODE_ENV: dev ? "development" : "production",
      EVE_BASE_URL: target.origin,
      // Without it, `next start` launches its own copy of the built runtime
      // on the same port, which fails as already in use.
      ...(dev ? {} : { EVE_NEXT_PRODUCTION_ORIGIN: target.origin }),
    },
  );
  next.stdout.pipe(process.stdout);
  // Next emits its public readiness URL on stdout; sanitize server diagnostics.
  next.stderr.on("data", () => {
    console.error("Next.js server diagnostic (details withheld)");
  });
} catch (error) {
  // Only emit our own fixed messages, never arbitrary filesystem/provider errors.
  const messages = new Set([
    "Missing local EVE rewrite; build the application first",
    "Local launcher requires a loopback EVE rewrite",
    "Agent runtime failed to start",
    "Agent runtime readiness timed out",
    "Agent runtime health check failed",
  ]);
  console.error(
    error instanceof Error && messages.has(error.message)
      ? error.message
      : "Unable to start the local production app",
  );
  await stop(1);
}
