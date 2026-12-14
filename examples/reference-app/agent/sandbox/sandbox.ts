import { DefaultSandbox, defineSandbox } from "eve/sandbox";

// Default bash/read_file/write_file tools target this isolated /workspace.
// eve picks Vercel Sandbox on Vercel and Docker locally. Without Docker,
// `eve dev` falls back to just-bash, which cannot close the network, so the
// deny-all policy below makes it refuse to open instead of running with
// egress. Secrets stay in the app runtime.
export const environment = DefaultSandbox.environment({
  vercel: { resources: { vcpus: 2 }, timeout: 30 * 60 * 1000 },
});

// eve can run this more than once for one session, so every step is
// idempotent.
export default defineSandbox(async ({ session }) => {
  const sandbox = await environment.open({ networkPolicy: "deny-all" });
  const result = await sandbox.run({
    command: "mkdir -p /workspace/results /workspace/scratch",
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `Sandbox setup failed (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
    );
  }
  await sandbox.writeTextFile({
    path: "SESSION_USER.txt",
    content: `${session.auth.current?.principalId ?? "unauthenticated"}\n`,
  });
  return sandbox;
});
