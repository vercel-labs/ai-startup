import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ArgError, flagBool, flagString, type ParsedArgs } from "../args.ts";
import { databaseEnvironment, databaseIssue } from "../setup/database.ts";
import { browserOpener, openBrowser, run } from "../setup/process.ts";
import { readLocalEnv } from "../setup/stripe.ts";
import {
  deploymentTarget,
  projectIssue,
  readProjectLink,
} from "../setup/vercel.ts";
import { readProjectState } from "../setup/walkthrough.ts";

// The owner command alone consumes the script's private output. Only a
// short-lived, owner-readable file path crosses the OS browser boundary.
async function openInvite(root: string, email: string, origin: URL) {
  const local =
    origin.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(origin.hostname) &&
    origin.port;
  if (!local) {
    const link = readProjectLink(root);
    if (
      !link ||
      origin.protocol !== "https:" ||
      origin.port ||
      !origin.hostname.includes(".") ||
      (await projectIssue(root, link, false)) ||
      !(await deploymentTarget(root, link, origin.hostname, true))
    ) {
      return "Choose a ready deployment of the linked project or the running local development origin.";
    }
  }
  if (!browserOpener())
    return "Open this workspace on a machine with a desktop browser to continue privately.";
  const env = readLocalEnv(root);
  if (databaseIssue(env))
    return "Verify the workspace database before inviting its owner.";
  const result = await run(
    process.execPath,
    [
      "--conditions=react-server",
      "--env-file-if-exists=.env.local",
      "--import",
      "tsx",
      "scripts/workspace-owner.ts",
      email,
    ],
    { cwd: root, env: databaseEnvironment(env), timeoutMs: 60000 },
  );
  const path = result.stdout.trim().split(/\r?\n/).at(-1);
  if (result.code !== 0 || !path || !/^\/sign-up#[a-f0-9]{64}$/.test(path))
    return "Could not create the invitation. Check the owner, database and schema.";
  const dir = mkdtempSync(join(tmpdir(), "workspace-owner-"));
  const file = join(dir, "invite.html");
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  const interrupt = () => process.exit(130);
  process.once("exit", cleanup);
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    // origin is canonical, the fragment has a strict alphabet. Do not log the
    // URL, pass it to an opener on argv, or put it inside the app.
    const url = origin.origin + path;
    writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>Workspace invitation</title><a rel="noreferrer" href="${url}">Continue to ${origin.hostname}</a>`,
      { flag: "wx", mode: 0o600 },
    );
    if (!(await openBrowser(root, file)))
      return "The browser did not open. Retry on the owner's desktop with the same email.";
    // Desktop openers return before the browser has loaded the document.
    await delay(5000);
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    process.off("exit", cleanup);
    cleanup();
  }
}

export async function ownerCommand(args: ParsedArgs) {
  const root = resolve(args.positional[0] ?? ".");
  const email = flagString(args, "email");
  const origin = URL.parse(flagString(args, "origin") ?? "");
  if (
    args.flags.has("dry-run") ||
    !email ||
    !/^[^\s@]+@[^\s@]+$/.test(email) ||
    !origin ||
    origin.href !== `${origin.origin}/` ||
    origin.username ||
    origin.password
  )
    throw new ArgError(
      "Provide --email and a bare --origin URL for the installation using this database.",
    );
  let error: string | undefined;
  try {
    error = readProjectState(root)?.features.includes("internal")
      ? await openInvite(root, email, origin)
      : "Choose an internal workspace.";
  } catch {
    error =
      "Owner sign-up could not open. Check the local workspace and browser.";
  }
  if (flagBool(args, "json"))
    process.stdout.write(
      `${JSON.stringify({
        ok: !error,
        status: error ? "failed" : "browser_opened",
        error,
      })}\n`,
    );
  else if (error) process.stderr.write(`${error}\n`);
  else
    process.stdout.write(
      "Private sign-up opened. Finish creating the owner account in your browser.\n",
    );
  return error ? 1 : 0;
}
