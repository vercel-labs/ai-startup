import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const appDirectory = fileURLToPath(new URL("../../", import.meta.url));

async function availablePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  await new Promise((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  if (!address || typeof address === "string")
    throw new Error("Unable to allocate test port");
  return address.port;
}

export async function startProductionServer(
  t,
  { authOrigin = false, dev = false } = {},
) {
  const port = authOrigin ? await availablePort() : 0;
  const server = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("../../scripts/start.mjs", import.meta.url)),
      ...(dev ? ["--dev"] : []),
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: appDirectory,
      env: {
        ...process.env,
        NODE_ENV: "production",
        APP_URL: "http://localhost:3000",
        ...(authOrigin ? { BETTER_AUTH_URL: `http://127.0.0.1:${port}` } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  let exited = false;
  const exit = new Promise((resolve) => {
    server.once("exit", () => {
      exited = true;
      resolve();
    });
  });
  t.after(async () => {
    if (!server.pid || exited) return;
    server.kill("SIGTERM");
    const force = setTimeout(() => server.kill("SIGKILL"), 5_000);
    force.unref();
    try {
      await exit;
    } finally {
      clearTimeout(force);
    }
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Production test server did not become ready")),
      30_000,
    );
    function consume(chunk) {
      if (process.env.AGENT_TEST_DIAGNOSTICS === "1") {
        for (const line of chunk.toString().split("\n")) {
          if (line.startsWith("AGENT_DIAGNOSTIC ")) t.diagnostic(line);
        }
      }
      output = (output + chunk.toString()).slice(-32_768);
      const url = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (url && Number(url[1]) > 0 && output.includes("Ready in")) {
        clearTimeout(timer);
        resolve(url[0]);
      }
    }
    server.stdout.on("data", consume);
    server.stderr.on("data", consume);
    // Don't dump server logs: third-party driver/auth errors can contain secrets.
    server.once("error", () => {
      clearTimeout(timer);
      reject(new Error("Unable to start production test server"));
    });
    server.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Production test server exited with code ${code}`));
    });
  });
}
