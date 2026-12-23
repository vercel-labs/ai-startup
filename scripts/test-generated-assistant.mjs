import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(
  new URL("../examples/reference-app/package.json", import.meta.url),
);
const { chromium, expect } = require("@playwright/test");
const { Client } = require("pg");
const source = process.env.CHAT_TEST_DATABASE_URL;

async function run(cwd, args, env) {
  const { stdout } = await promisify(execFile)(process.execPath, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 90_000,
  });
  return stdout;
}

// The generated app uses the Neon HTTP driver. This local fixture forwards its
// wire requests only to the dedicated disposable database, including batches.
async function neonFixture(t, connectionString) {
  const fault = { nextIndexWrite: false, session: undefined };
  const server = createServer(async (request, response) => {
    const db = new Client({ connectionString });
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString());
      const batch = Array.isArray(payload.queries);
      const queries = batch ? payload.queries : [payload];
      await db.connect();
      if (batch) await db.query("BEGIN");
      const results = [];
      for (const { query, params } of queries) {
        if (
          fault.nextIndexWrite &&
          /^insert into "conversation"/i.test(query)
        ) {
          fault.nextIndexWrite = false;
          fault.session = params[0];
          throw Object.assign(new Error("Index temporarily unavailable"), {
            code: "08006",
          });
        }
        const result = await db.query({
          text: query,
          values: params,
          rowMode: "array",
          types: { getTypeParser: () => (raw) => raw },
        });
        results.push(result);
      }
      if (batch) await db.query("COMMIT");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(batch ? { results } : results[0]));
    } catch (error) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          code: error.code,
          message: "Local fixture database query failed",
        }),
      );
    } finally {
      await db.end().catch(() => {});
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { endpoint: `http://127.0.0.1:${server.address().port}/sql`, fault };
}

async function serve(t, cwd, env) {
  const child = spawn(
    process.execPath,
    [
      "scripts/start.mjs",
      "--dev",
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      new URL(env.BETTER_AUTH_URL).port,
    ],
    {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const drain = (chunk) => {
    output = (output + chunk.toString()).slice(-5_000);
  };
  child.stdout.on("data", drain);
  child.stderr.on("data", drain);
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  });
  for (let attempt = 0; attempt < 200; attempt++) {
    if (output.includes("Ready in")) return () => output;
    if (child.exitCode !== null) break;
    await wait(200);
  }
  throw new Error(`Generated app did not start: ${output}`);
}

async function freeOrigin() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

const stub = `
import { MockLanguageModelV4 } from "ai/test";
export const testModel = new MockLanguageModelV4({
  doStream: async ({ prompt, abortSignal }) => ({
    stream: new ReadableStream({
      async start(controller) {
        const id = "reply";
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id });
        controller.enqueue({ type: "text-delta", id, delta: "Fixture reply" });
        if (JSON.stringify(prompt.at(-1)).includes("Hold this reply")) {
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, 30_000);
            abortSignal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
          });
          if (abortSignal?.aborted) return controller.close();
        }
        controller.enqueue({ type: "text-end", id });
        controller.enqueue({
          type: "finish", finishReason: { unified: "stop" },
          usage: { inputTokens: { total: 20 }, outputTokens: { total: 3 } },
        });
        controller.close();
      },
    }),
  }),
});
`;

if (!source && !process.env.CI)
  console.error(
    "Set CHAT_TEST_DATABASE_URL to a disposable loopback Postgres instance to run this browser test.",
  );

for (const mode of process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["internal", "subscription"]) {
  test(`generated ${mode} assistant recovers an accepted chat and can stop a reply`, {
    timeout: 180_000,
  }, async (t) => {
    assert.ok(source, "CHAT_TEST_DATABASE_URL is required");
    assert.ok(["internal", "subscription"].includes(mode));
    const cleanup = [];
    const fixture = { after: (action) => cleanup.unshift(action) };
    t.after(async () => {
      const errors = [];
      for (const action of cleanup) {
        try {
          await action();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length)
        throw new AggregateError(errors, "Assistant fixture cleanup failed");
    });
    const connection = new URL(source);
    assert.ok(
      ["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname),
    );
    const admin = new Client({ connectionString: source });
    await admin.connect();
    const name = `ai_startup_chat_${process.pid}_${mode}`;
    let cwd;
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      cwd = mkdtempSync(join(tmpdir(), "ai-startup-chat-"));
    } catch (error) {
      await admin.end();
      throw error;
    }
    fixture.after(async () => {
      await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.end();
      rmSync(cwd, { force: true, recursive: true });
    });
    connection.pathname = `/${name}`;
    const db = new Client({ connectionString: connection.href });
    await db.connect();
    fixture.after(() => db.end());
    const { endpoint, fault } = await neonFixture(fixture, connection.href);
    const origin = await freeOrigin();
    // This is an isolated generated fixture. Do not inherit a linked project,
    // application database, model credentials or billing credentials.
    const env = {
      PATH: process.env.PATH,
      HOME: cwd,
      TMPDIR: cwd,
      DATABASE_URL: connection.href,
      BETTER_AUTH_URL: origin,
      STRIPE_SECRET_KEY: "sk_test_placeholder",
      STRIPE_WEBHOOK_SECRET: "whsec_placeholder",
      NEXT_TELEMETRY_DISABLED: "1",
      EVE_TELEMETRY_DISABLED: "1",
      // This fixture tests chat with a stub model and doesn't run sandbox tools.
      // Use the same dev fallback on runners with or without a Docker daemon.
      EVE_DOCKER_PATH: join(cwd, "no-docker"),
    };
    const app = join(cwd, "sample");
    await run(
      root,
      [
        "packages/cli/bin/ai-startup.mjs",
        app,
        "--mode",
        mode,
        "--features",
        "none",
        "--no-integrations",
        "--no-install",
        "--no-git",
        "--no-setup",
        "--yes",
      ],
      env,
    );
    // Use the locked workspace dependencies. The modes above still supply
    // their respective auth and billing features without optional extras.
    symlinkSync(
      join(root, "examples/reference-app/node_modules"),
      join(app, "node_modules"),
      "dir",
    );
    const neon = join(app, "lib/db/neon.ts");
    writeFileSync(
      neon,
      readFileSync(neon, "utf8").replace(
        'import { neon } from "@neondatabase/serverless";',
        `import { neon, neonConfig } from "@neondatabase/serverless";\nneonConfig.fetchEndpoint = () => ${JSON.stringify(endpoint)};`,
      ),
    );
    writeFileSync(join(app, "lib/agent/test-model.ts"), stub);
    const model = join(app, "lib/agent/model.ts");
    writeFileSync(
      model,
      'import { testModel } from "./test-model";\n' +
        readFileSync(model, "utf8")
          .replace('gateway(id === "auto" ? selection.model : id)', "testModel")
          .replace(
            'modelOptions: id === "auto" ? selection.modelOptions : undefined',
            "modelContextWindowTokens: 64_000, modelOptions: undefined",
          ),
    );
    await run(
      app,
      [
        "--conditions=react-server",
        "--env-file=.env.local",
        "./node_modules/drizzle-kit/bin.cjs",
        "push",
      ],
      env,
    );
    const email = "owner@example.test";
    const signup =
      mode === "internal"
        ? (
            await run(
              app,
              [
                "--conditions=react-server",
                "--env-file=.env.local",
                "--import",
                "tsx",
                "scripts/workspace-owner.ts",
                email,
              ],
              env,
            )
          ).match(/\/sign-up#[a-f0-9]{64}/)?.[0]
        : "/sign-up";
    assert.ok(signup);
    const appOutput = await serve(fixture, app, env);

    const browser = await chromium.launch({
      ...(process.env.CHAT_TEST_BROWSER
        ? { executablePath: process.env.CHAT_TEST_BROWSER }
        : {}),
    });
    fixture.after(() => browser.close());
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    const signUp = await page.goto(origin + signup);
    assert.ok(signUp?.ok(), appOutput());
    await page.getByLabel("Name", { exact: true }).fill("Workspace Owner");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page
      .getByLabel("Password", { exact: true })
      .fill("a-test-only-password");
    await page.getByRole("button", { name: "Create account" }).click();
    if (mode === "subscription") {
      await expect(page).toHaveURL(/\/plans$/, { timeout: 25_000 });
      const {
        rows: [user],
      } = await db.query('SELECT id FROM "user" WHERE email=$1', [email]);
      await db.query(
        "INSERT INTO subscription (user_id, plan, status) VALUES ($1, 'free', 'active')",
        [user.id],
      );
      await page.goto(origin + "/dashboard/agent");
    }
    const composer = page.getByRole("textbox", { name: "Message" });
    await expect(composer).toBeEnabled({ timeout: 25_000 });
    if (mode === "subscription") {
      const pdf = Buffer.alloc(32 * 1024);
      pdf.write("%PDF-1.7");
      await page.locator('input[type="file"]').setInputFiles({
        name: "sample.pdf",
        mimeType: "application/pdf",
        buffer: pdf,
      });
      await expect(
        page.getByText(/attachments need more tokens/),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Send message" }),
      ).toBeDisabled();
      await page.getByRole("button", { name: "Remove sample.pdf" }).click();
    }
    fault.nextIndexWrite = true;
    await composer.fill("Recover my first chat");
    await page.getByRole("button", { name: "Send message" }).click();
    const recover = page.getByRole("button", { name: "Recover chat" });
    await expect(recover).toBeVisible({ timeout: 30_000 });
    assert.ok(fault.session);
    await recover.click();
    try {
      await expect(
        page.getByText("Fixture reply", { exact: true }),
      ).toBeVisible({
        timeout: 40_000,
      });
    } catch (error) {
      const response = await page.request
        .get(`${origin}/eve/v1/session/${fault.session}/stream?follow=false`, {
          timeout: 3_000,
        })
        .catch(() => null);
      const events = await response?.text();
      const tail = events
        ?.trim()
        .split("\n")
        .slice(-8)
        .map((line) => {
          try {
            const envelope = JSON.parse(line);
            return envelope.type ?? envelope.$eve ?? "(unknown event)";
          } catch {
            return "(invalid event)";
          }
        });
      t.diagnostic(
        `Eve stream: HTTP ${response?.status() ?? "unavailable"}; ${tail?.join(", ") || "no events"}\n${appOutput()}`,
      );
      throw error;
    }
    assert.equal(new URL(page.url()).searchParams.get("chat"), fault.session);
    const saved = await db.query("SELECT session_id FROM conversation");
    assert.deepEqual(saved.rows, [{ session_id: fault.session }]);
    await expect(composer).toBeEnabled();
    await page.getByRole("link", { name: "Start chat" }).click();
    const resume = page.waitForRequest((request) =>
      new URL(request.url()).pathname.endsWith("/stream"),
    );
    await page.getByRole("link", { name: "Recover my first chat" }).click();
    const replay = new URL((await resume).url());
    assert.ok(
      Number(replay.searchParams.get("startIndex")) > 0,
      "reopens at the cached cursor",
    );
    await page.reload();
    await expect(page.getByText("Fixture reply", { exact: true })).toHaveCount(
      1,
      { timeout: 25_000 },
    );
    await composer.fill("Hold this reply");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Fixture reply", { exact: true })).toHaveCount(
      2,
      { timeout: 25_000 },
    );
    if (mode === "subscription")
      await db.query("UPDATE agent_usage SET input_tokens = 50000");
    const cancelled = page.waitForResponse(
      (response) =>
        response.url().endsWith("/cancel") &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Stop response" }).click();
    assert.equal((await cancelled).status(), 202);
  });
}
