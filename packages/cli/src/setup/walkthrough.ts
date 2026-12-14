// The guided setup. Each step states what it is about to do, shows the exact
// command, and asks. Nothing runs unattended, nothing provisions a paid
// resource without the user saying yes to that specific command, and a step
// that fails is reported as failed rather than skipped past.
//
// The walkthrough is resumable: every step re-reads the real state first, so
// running it twice does not create a second database or a duplicate connector.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Connection } from "@ai-startup/feature-kit";
import {
  listenForwardArgv,
  listenSecretArgv,
  paidTiers,
  priceCreateArgv,
  priceLookupArgv,
  productCreateArgv,
  WEBHOOK_PATH,
  webhookEndpointArgv,
} from "../catalog/billing.ts";
import {
  CONNECT_REDIRECT_URI,
  connections as connectionCatalog,
  connectorArgv,
} from "../catalog/connections.ts";
import {
  bullet,
  failure,
  heading,
  info,
  line,
  log,
  note,
  command as printCommand,
  skipped,
  spinner,
  success,
  warn,
} from "../tui/output.ts";
import {
  confirm,
  isInteractive,
  select,
  stepAction,
  text,
} from "../tui/prompt.ts";
import {
  blockedByPlan,
  checkGatewayAccess,
  describeVerdict,
  type ModelVerdict,
  pickModels,
  writeAgentModels,
  FREE_TIER_MODELS_URL,
  gatewayCredential,
  readAgentModels,
} from "./gateway.ts";
import { formatCommand, type RunResult, run, which } from "./process.ts";
import {
  endpointSecret,
  firstListedId,
  isWebhookSecret,
  keyMode,
  listenSecret,
  objectId,
  readLocalEnv,
  stripeInstalled,
  writeLocalEnv,
} from "./stripe.ts";
import {
  addEnv,
  envAddArgv,
  attachArgv,
  type Connector,
  deploymentUrl,
  listConnectors,
  listEnv,
  type ProjectLink,
  parseConnectorUid,
  productionDomain,
  pullEnv,
  readCatalogConnectorUid,
  readProjectLink,
  scopeArgs,
  uploadedEnvFiles,
  vercelInstalled,
  whoami,
  writeCatalogConnectorUid,
} from "./vercel.ts";

export type StepStatus = "done" | "already" | "skipped" | "failed" | "stopped";

export interface StepOutcome {
  id: string;
  title: string;
  status: StepStatus;
  detail?: string;
}

export interface ProjectState {
  root: string;
  projectName: string;
  connectName: string;
  packageManager: string;
  features: string[];
  connections: string[];
}

export function readProjectState(root: string): ProjectState | null {
  const path = join(root, ".ai-startup.json");
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<{
      projectName: string;
      connectName: string;
      packageManager: string;
      features: string[];
      connections: string[];
    }>;
    return {
      root,
      projectName: parsed.projectName ?? "app",
      connectName: parsed.connectName ?? parsed.projectName ?? "app",
      packageManager: parsed.packageManager ?? "npm",
      features: parsed.features ?? [],
      connections: parsed.connections ?? [],
    };
  } catch {
    return null;
  }
}

export interface WalkthroughOptions {
  state: ProjectState;
  /** Accept every step without asking. Still never invents credentials. */
  assumeYes: boolean;
  /** Skip anything that provisions or deploys. */
  dryRun: boolean;
}

interface StepContext {
  cwd: string;
  assumeYes: boolean;
  dryRun: boolean;
  outcomes: StepOutcome[];
  stopped: boolean;
  /** Name for the Vercel project and the resources provisioned into it. */
  projectName: string;
  /** Who the terminal is signed in as, once preflight has asked. */
  account?: string;
  /** The linked project, once the link step has found or made one. */
  link: ProjectLink | null;
}

/* -------------------------------------------------------------------------- */

async function ask(
  context: StepContext,
  options: {
    id: string;
    title: string;
    detail?: string;
    /** Shown under the detail, quieter than the sentence about the command. */
    aside?: string;
    command?: string | readonly string[];
    canSkip: boolean;
  },
): Promise<"run" | "skip" | "quit"> {
  heading(options.title);
  if (options.detail) log(options.detail);
  if (options.aside) log(options.aside, "quiet");
  if (options.command) printCommand(options.command);
  // `--yes` and a pipe still print the step and move on. An interactive dry
  // run asks, and "Run it" does not execute: the caller sees `dryRun` and
  // stops before the command.
  if (context.assumeYes) return context.dryRun ? "skip" : "run";
  if (context.dryRun && !isInteractive()) return "skip";
  return stepAction({
    message: "Run this step?",
    canSkip: options.canSkip,
    dryRun: context.dryRun,
  });
}

/** A command with the sentence that says what it does, for steps that print several. */
function showCommand(sentence: string, rendered: string) {
  line();
  log(sentence);
  printCommand(rendered);
}

function record(
  context: StepContext,
  id: string,
  title: string,
  status: StepStatus,
  detail?: string,
) {
  // In a dry run every step is skipped for the same reason, and saying so in
  // the summary keeps it from reading like the CLI made a choice for you.
  const reason =
    detail ?? (context.dryRun && status === "skipped" ? "dry run" : undefined);
  context.outcomes.push({ id, title, status, detail: reason });
  if (status === "stopped") context.stopped = true;
}

/* -------------------------------------------------------------------------- */
/* Steps                                                                      */

const globalInstallArgv: Record<string, string[]> = {
  npm: ["install", "--global"],
  pnpm: ["add", "--global"],
  bun: ["add", "--global"],
};

/**
 * The package manager the project already uses is the one the user is known to
 * have, so it goes first. npm is the fallback because every Node installation
 * ships it, and because yarn deliberately has no entry here: `yarn global add`
 * was removed in yarn 2, so offering it would print a command that fails on
 * every modern yarn.
 */
function globalInstall(
  packageManager: string,
  pkg: string,
): [string, string[]] {
  const argv = globalInstallArgv[packageManager];
  if (argv && which(packageManager)) return [packageManager, [...argv, pkg]];
  return ["npm", [...(globalInstallArgv.npm as string[]), pkg]];
}

function explainInstallFailure(
  result: RunResult,
  command: string,
  cliName: string,
) {
  if (result.missing) {
    failure(
      `\`${command}\` could not be started.`,
      `Install the ${cliName} yourself, then run \`npx ai-startup setup\` again.`,
    );
    return;
  }
  if (result.cancelled) {
    warn("The install was cancelled.");
    return;
  }
  const tail = result.stderr.trim().split("\n").slice(-6).join("\n");
  if (tail) log(tail);
  // A global prefix owned by root is the usual reason this fails, and npm
  // reports it as a bare EACCES that reads like a bug in this CLI.
  if (/EACCES|EPERM|permission denied/i.test(result.stderr)) {
    failure(
      "The global install directory is not writable by your user.",
      `Re-run the printed command with sudo, or point ${command} at a prefix you own, then run \`npx ai-startup setup\` again.`,
    );
    return;
  }
  failure(
    "The install did not complete.",
    `Install the ${cliName} yourself, then run \`npx ai-startup setup\` again.`,
  );
}

/**
 * Every step after preflight shells out to `vercel`, so a missing CLI ends the
 * walkthrough. Offering to install it keeps that from being a dead end. This is
 * the only thing the walkthrough installs outside the generated project, so it
 * is named, shown as argv, and asked for on its own.
 */
async function ensureVercelCli(
  context: StepContext,
  packageManager: string,
): Promise<boolean> {
  const [command, argv] = globalInstall(packageManager, "vercel");
  warn("The Vercel CLI is not on your PATH.");
  log(
    "The rest of the walkthrough runs `vercel`. Installing it globally is the only change made outside the project.",
  );
  printCommand(formatCommand(command, argv));

  if (context.dryRun) {
    if (!context.assumeYes && isInteractive()) {
      const action = await stepAction({
        message: "Run this step?",
        canSkip: true,
        dryRun: true,
      });
      if (action === "quit") {
        record(context, "preflight", "Vercel CLI available", "stopped");
        return false;
      }
    }
    record(context, "preflight", "Vercel CLI available", "skipped", "dry run");
    return true;
  }

  const shouldInstall = context.assumeYes
    ? true
    : await confirm({
        message: "Install the Vercel CLI now?",
        initialValue: true,
      });
  if (!shouldInstall) {
    skipped(
      "Skipped installing the Vercel CLI.",
      "Install it yourself, then run `npx ai-startup setup` again. Everything generated so far is untouched.",
    );
    record(
      context,
      "preflight",
      "Vercel CLI available",
      "skipped",
      "install declined",
    );
    return false;
  }

  const progress = spinner(`Installing the Vercel CLI with ${command}`);
  const result = await run(command, argv, {
    cwd: context.cwd,
    timeoutMs: 5 * 60_000,
  });
  if (result.code !== 0) {
    progress.stop("Could not install the Vercel CLI", "failure");
    explainInstallFailure(result, command, "Vercel CLI");
    record(
      context,
      "preflight",
      "Vercel CLI available",
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : "install failed",
    );
    return false;
  }
  // The install can succeed into a global bin directory that is not on the
  // PATH this process started with, which leaves `vercel` real but uncallable
  // from here. Saying so beats reporting success and failing on the next step.
  if (!vercelInstalled()) {
    progress.stop("Installed, but `vercel` is still not on PATH", "warn");
    log(
      `${command} reported success, so the package is installed; its global bin directory is not on this shell's PATH. Open a new terminal and run \`npx ai-startup setup\` again.`,
    );
    record(
      context,
      "preflight",
      "Vercel CLI available",
      "failed",
      "installed but not on PATH",
    );
    return false;
  }
  progress.stop("Vercel CLI installed");
  return true;
}

async function stepPreflight(
  context: StepContext,
  packageManager: string,
): Promise<boolean> {
  if (vercelInstalled()) {
    success("Vercel CLI is installed");
    record(context, "preflight", "Vercel CLI available", "done");
    return true;
  }
  const installed = await ensureVercelCli(context, packageManager);
  // A dry run already recorded this step. A real install has not.
  if (installed && !context.dryRun) {
    record(context, "preflight", "Vercel CLI available", "done");
  }
  return installed;
}

/**
 * The link step is where sign-in shows up. `vercel whoami` is a check, so it
 * is not its own prompt; a missing login is the one case that asks.
 */
async function ensureSignedIn(context: StepContext): Promise<boolean> {
  const probe = spinner("Checking Vercel authentication");
  const user = await whoami(context.cwd);
  if (user) {
    context.account = user;
    probe.stop(`Signed in to Vercel as ${user}`);
    return true;
  }
  probe.stop("Not signed in to Vercel", "warn");
  const shouldLogin = context.assumeYes
    ? false
    : await confirm({
        message: "Run `vercel login` now?",
        initialValue: true,
      });
  if (!shouldLogin) {
    record(
      context,
      "vercel-link",
      "Link a Vercel project",
      "skipped",
      "not signed in",
    );
    return false;
  }
  const result = await run("vercel", ["login"], {
    cwd: context.cwd,
    interactive: true,
  });
  if (result.code !== 0) {
    if (result.cancelled) warn("`vercel login` was cancelled.");
    else failure("`vercel login` did not complete.");
    record(
      context,
      "vercel-link",
      "Link a Vercel project",
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : undefined,
    );
    return false;
  }
  // `vercel login` exits 0 when the device flow is abandoned, so only
  // `whoami` can say whether it worked.
  const signedIn = await whoami(context.cwd);
  if (!signedIn) {
    warn("Still not signed in to Vercel after `vercel login`.");
    record(
      context,
      "vercel-link",
      "Link a Vercel project",
      "skipped",
      "not signed in",
    );
    return false;
  }
  context.account = signedIn;
  return true;
}

async function stepLink(context: StepContext): Promise<boolean> {
  if (!context.dryRun && !(await ensureSignedIn(context))) return false;
  const existing = readProjectLink(context.cwd);
  if (existing) {
    context.link = existing;
    const who = context.account ? ` as ${context.account}` : "";
    success(
      `Already linked to Vercel project ${existing.projectName ?? existing.projectId}${who}`,
    );
    record(context, "vercel-link", "Link a Vercel project", "already");
    return true;
  }
  const signedIn = context.account
    ? `Signed in as ${context.account}. `
    : "Uses the account this terminal is signed in as. ";
  // Without `--project`, `vercel link` proposes the directory name, which
  // need not match the name chosen when the app was generated.
  const argv = ["link", "--project", context.projectName];
  const action = await ask(context, {
    id: "vercel-link",
    title: "Link a Vercel project",
    detail: `${signedIn}Creates or attaches the Vercel project ${context.projectName}. The database, the connectors, and the deployments all attach to this project, so the rest of the walkthrough depends on it.`,
    command: formatCommand("vercel", argv),
    canSkip: false,
  });
  if (action === "quit") {
    record(context, "vercel-link", "Link a Vercel project", "stopped");
    return false;
  }
  if (action === "skip" || context.dryRun) {
    record(context, "vercel-link", "Link a Vercel project", "skipped");
    return false;
  }
  const result = await run("vercel", argv, {
    cwd: context.cwd,
    interactive: true,
  });
  const link = readProjectLink(context.cwd);
  if (result.code !== 0 || !link) {
    if (result.cancelled) {
      warn(
        "`vercel link` was cancelled.",
        "Nothing after this can run without a linked project, so the remaining steps are recorded for later.",
      );
    } else {
      failure("`vercel link` did not produce a project link.");
    }
    record(
      context,
      "vercel-link",
      "Link a Vercel project",
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : undefined,
    );
    return false;
  }
  context.link = link;
  success(`Linked to ${link.projectName ?? link.projectId}`);
  record(context, "vercel-link", "Link a Vercel project", "done");
  return true;
}

async function stepNeon(context: StepContext): Promise<void> {
  // `install` resolves its team from the CLI's current scope, not from the
  // project link, so the linked org is passed explicitly or the database lands
  // in whichever account the terminal happens to be switched to.
  const argv = [
    "install",
    "neon",
    "--name",
    context.projectName,
    ...scopeArgs(context.link),
  ];
  // A re-run must not open the Marketplace flow for a second database.
  if (!context.dryRun) {
    const { keys } = await listEnv(context.cwd, "development");
    if (keys.includes("DATABASE_URL")) {
      success("Neon: DATABASE_URL is already on this project");
      record(context, "neon", "Provision Neon", "already");
      return;
    }
  }
  const action = await ask(context, {
    id: "neon",
    title: "Provision a Neon Postgres database",
    detail:
      "Opens the Vercel Marketplace flow in your browser. You accept the provider terms and pick the plan; this CLI does not accept them for you. Afterwards, enable the Development environment on the connection so local work has credentials.",
    command: formatCommand("vercel", argv),
    canSkip: true,
  });
  if (action === "quit") {
    record(context, "neon", "Provision Neon", "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    if (!context.dryRun) {
      skipped(
        "Skipped Neon provisioning",
        "Connect any Postgres database by setting DATABASE_URL in .env.local.",
      );
    }
    record(context, "neon", "Provision Neon", "skipped");
    return;
  }
  const result = await run("vercel", argv, {
    cwd: context.cwd,
    interactive: true,
  });
  if (result.code !== 0) {
    if (result.cancelled) {
      warn(
        "Neon provisioning was cancelled.",
        "Set DATABASE_URL in .env.local yourself, or re-run setup to try again.",
      );
    } else {
      failure(
        "`vercel install neon` exited non-zero.",
        "If a database already exists, connect it to this project in the dashboard instead of creating a second one.",
      );
    }
    record(
      context,
      "neon",
      "Provision Neon",
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : undefined,
    );
    return;
  }
  success("Neon integration step completed");
  record(context, "neon", "Provision Neon", "done");
}

// The local webhook secret comes from `stripe listen`, which is different from
// the hosted endpoint's secret stored on Vercel, so it stays local too.
const LOCAL_ONLY_KEYS = new Set([
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "STRIPE_WEBHOOK_SECRET",
]);

/**
 * Pulls Vercel's development values without destroying the locally generated
 * secret. `vercel env pull` overwrites the file, so the local-only keys are
 * read first and merged back.
 */
async function stepPullEnv(context: StepContext): Promise<void> {
  const envPath = join(context.cwd, ".env.local");
  const action = await ask(context, {
    id: "env-pull",
    title: "Pull development environment variables",
    detail:
      "Writes the database connection strings into .env.local. Values are never printed. Your locally generated auth secret is preserved.",
    command: formatCommand("vercel", [
      "env",
      "pull",
      ".env.local",
      "--environment",
      "development",
      ...scopeArgs(context.link),
    ]),
    canSkip: true,
  });
  if (action === "quit") {
    record(context, "env-pull", "Pull environment variables", "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    record(context, "env-pull", "Pull environment variables", "skipped");
    return;
  }

  const preserved = new Map<string, string>();
  if (existsSync(envPath)) {
    for (const rawLine of readFileSync(envPath, "utf8").split("\n")) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(rawLine);
      if (match?.[1] && LOCAL_ONLY_KEYS.has(match[1])) {
        preserved.set(match[1], match[2] ?? "");
      }
    }
  }

  const progress = spinner("Pulling development environment");
  const result = await pullEnv(context.cwd, context.link, "development");
  if (result.code !== 0) {
    progress.stop("Could not pull environment variables", "failure");
    log(
      "If Vercel reports no variables for Development, enable that environment on the Neon connection and run this step again.",
    );
    record(context, "env-pull", "Pull environment variables", "failed");
    return;
  }

  const pulled = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const missing = [...preserved].filter(
    ([key]) => !new RegExp(`^${key}=`, "m").test(pulled),
  );
  if (missing.length > 0) {
    writeFileSync(
      envPath,
      `${pulled.trimEnd()}\n\n# Restored by ai-startup: these stay local and are not uploaded.\n${missing
        .map(([key, value]) => `${key}=${value}`)
        .join("\n")}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
  }
  const keys = [...pulled.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(
    (match) => match[1] as string,
  );
  progress.stop(`Pulled ${keys.length} variables into .env.local`);
  if (!keys.includes("DATABASE_URL")) {
    warn(
      "DATABASE_URL is still missing.",
      "The Neon connection probably has Development disabled. Enable it in the Vercel dashboard, then re-run `npx ai-startup setup`.",
    );
  }
  record(context, "env-pull", "Pull environment variables", "done");
}

async function stepDbPush(
  context: StepContext,
  packageManager: string,
): Promise<void> {
  // drizzle-kit connects before it prints anything useful, so without a
  // database URL it fails with a driver error that reads like a broken schema.
  // The real state is simpler: there is nothing to apply to yet.
  const envPath = join(context.cwd, ".env.local");
  const hasDatabaseUrl =
    existsSync(envPath) &&
    /^DATABASE_URL=.+/m.test(readFileSync(envPath, "utf8"));
  if (!hasDatabaseUrl && !context.dryRun) {
    skipped(
      "Skipped applying the schema: DATABASE_URL is not set in .env.local.",
      "Provision or connect a database first, pull the Development environment, then re-run `npx ai-startup setup`.",
    );
    record(
      context,
      "db-push",
      "Apply database schema",
      "skipped",
      "DATABASE_URL missing",
    );
    return;
  }
  const action = await ask(context, {
    id: "db-push",
    title: "Apply the schema to your development database",
    detail:
      "drizzle-kit prints the SQL and applies it; it stops to ask only before statements that drop or truncate data. This is a direct schema change, not a versioned migration. Never point it at production.",
    command: `${packageManager} run db:push`,
    canSkip: true,
  });
  if (action === "quit") {
    record(context, "db-push", "Apply database schema", "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    record(context, "db-push", "Apply database schema", "skipped");
    return;
  }
  const result = await run(packageManager, ["run", "db:push"], {
    cwd: context.cwd,
    interactive: true,
  });
  if (result.code !== 0) {
    if (result.cancelled) {
      // drizzle-kit only pauses before data-loss statements, so a cancel may
      // land after some statements were applied.
      warn(
        "`db:push` was cancelled.",
        "If you had already accepted the statements, re-run it to finish applying them.",
      );
    } else {
      failure(
        "`db:push` exited non-zero. The schema may be partially applied.",
      );
    }
    record(
      context,
      "db-push",
      "Apply database schema",
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : undefined,
    );
    return;
  }
  success("Schema applied");
  record(context, "db-push", "Apply database schema", "done");
}

const BUY_CREDITS_DEFAULT = "10";

/**
 * The assistant's models are not available to this team. Says so in two lines,
 * then offers the fixes the CLI can do itself: switch to models the team can
 * call (free), or buy credits once the person approves the exact amount.
 * `--yes` and a pipe never spend money or edit code; they print both fixes.
 */
async function resolveBlockedAssistant(
  context: StepContext,
  state: {
    id: string;
    title: string;
    verdicts: ModelVerdict[];
    account: "available" | "unavailable" | "unknown";
    eligible: string[];
    attempt: number;
  },
): Promise<void> {
  const { id, title, verdicts, account, eligible, attempt } = state;
  const project = context.link?.projectName ?? context.projectName;
  const freeTier = account !== "unavailable" && blockedByPlan(verdicts);
  const pick = account === "unavailable" ? null : pickModels(eligible);
  const buyArgv = (dollars: string) => [
    "buy",
    "credits",
    "gateway",
    dollars,
    "--amount",
    Number(dollars).toFixed(2),
    ...scopeArgs(context.link),
  ];

  failure("The assistant can't answer messages yet");
  if (account === "unavailable") {
    log(
      "AI Gateway is refusing this team: a spending limit, an empty balance, or a blocked account. The AI Gateway tab in the Vercel dashboard says which.",
    );
  } else if (freeTier) {
    const primary = verdicts[0]?.id ?? "the assistant's model";
    log(
      `The Vercel team that owns ${project} is on AI Gateway's free tier, which doesn't include ${primary}${verdicts.length > 1 ? " or its fallbacks" : ""}.`,
    );
  } else {
    log("This team can't use the assistant's models:");
    for (const verdict of verdicts.filter((v) => v.status !== "eligible"))
      bullet(describeVerdict(verdict));
  }
  log(
    "Everything else works: sign-in, the dashboard, and billing. Only the assistant is affected.",
    "quiet",
  );

  const detail =
    account === "unavailable" ? "team not accepted" : "model not available";
  if (context.assumeYes || !isInteractive()) {
    log("Fix it with either of these, then re-run setup:");
    if (pick)
      bullet(
        `Use free-tier models: set \`model\` in agent/agent.ts to "${pick.model}"${pick.fallbacks.length > 0 ? ` and its fallbacks to ${pick.fallbacks.join(", ")}` : ""}.`,
      );
    bullet(
      `Buy credits: ${formatCommand("vercel", buyArgv(BUY_CREDITS_DEFAULT))} (charges $${BUY_CREDITS_DEFAULT}; any amount works).`,
    );
    record(context, id, title, "failed", detail);
    return;
  }

  type Fix = "switch" | "buy" | "skip" | "stop";
  const options: Array<{ value: Fix; label: string; hint?: string }> = [];
  if (pick)
    options.push({
      value: "switch",
      label: "Use free-tier models",
      hint: `${pick.model}${pick.fallbacks.length > 0 ? `, falling back to ${pick.fallbacks.join(" and ")}` : ""}. No cost; edits agent/agent.ts`,
    });
  options.push(
    {
      value: "buy",
      label: "Buy AI Gateway credits",
      hint: "keeps the current models; you choose and approve the amount",
    },
    {
      value: "skip",
      label: "Skip for now",
      hint: "the assistant fails every message until this is fixed",
    },
    { value: "stop", label: "Stop setup here" },
  );
  const fix = await select<Fix>({
    message: "How do you want to fix it?",
    options,
    initialValue: options[0]?.value,
  });

  if (fix === "stop" || fix === "skip") {
    record(context, id, title, fix === "stop" ? "stopped" : "failed", detail);
    return;
  }

  if (fix === "switch" && pick) {
    if (!writeAgentModels(context.cwd, pick.model, pick.fallbacks)) {
      warn(
        "agent/agent.ts does not name its models as plain strings, so it was left alone.",
      );
      record(context, id, title, "failed", detail);
      return;
    }
    success(
      `agent/agent.ts now uses ${[pick.model, ...pick.fallbacks].join(", ")}`,
    );
  }

  if (fix === "buy") {
    const dollars = await text({
      message: "How many dollars of AI Gateway credits?",
      initialValue: BUY_CREDITS_DEFAULT,
      hint: "Buying credits ends the team's monthly free credit.",
      validate: (value) =>
        /^\d+(\.\d{1,2})?$/.test(value.trim()) && Number(value) >= 1
          ? undefined
          : "Enter a dollar amount of at least 1, such as 10.",
    });
    const amount = dollars.trim();
    printCommand(formatCommand("vercel", buyArgv(amount)));
    const approved = await confirm({
      message: `Charge $${Number(amount).toFixed(2)} to this team for AI Gateway credits?`,
      initialValue: false,
      yesLabel: "Yes, charge it",
      noLabel: "No",
    });
    if (!approved) {
      record(context, id, title, "failed", detail);
      return;
    }
    const result = await run("vercel", buyArgv(amount), {
      cwd: context.cwd,
      interactive: true,
    });
    if (result.code !== 0) {
      failure(
        "The purchase did not go through.",
        "Nothing was charged unless the Vercel CLI said otherwise above.",
      );
      record(context, id, title, "failed", "credit purchase failed");
      return;
    }
    success(`Bought $${Number(amount).toFixed(2)} of AI Gateway credits`);
  }

  // Check again so the summary reports what is true now, not what was tried.
  if (attempt < 2) {
    await stepGatewayModels(context, attempt + 1);
    return;
  }
  record(context, id, title, "failed", detail);
}

/**
 * A read-only question to AI Gateway, so it does not ask first. It is the one
 * place a free-tier team learns, before deploying, that the assistant's models
 * are not covered; the build and the deploy both succeed regardless.
 */
async function stepGatewayModels(
  context: StepContext,
  attempt = 0,
): Promise<void> {
  const id = "gateway-models";
  const title = "AI Gateway model access";
  if (attempt === 0)
    heading("Check that AI Gateway can serve the assistant's models");
  const models = readAgentModels(context.cwd);
  const credential = gatewayCredential(context.cwd);
  if (attempt === 0)
    log(
      `Asks AI Gateway whether this team can use ${models.length > 0 ? models.join(", ") : "the models in agent/agent.ts"}. It reads the credential from .env.local, does not print it, and charges nothing.`,
    );
  if (context.dryRun) {
    record(context, id, title, "skipped");
    return;
  }
  if (models.length === 0) {
    skipped(
      "Skipped: agent/agent.ts does not name its model as a string.",
      `Compare it against ${FREE_TIER_MODELS_URL} yourself.`,
    );
    record(context, id, title, "skipped", "model not readable");
    return;
  }
  if (!credential) {
    skipped(
      "Skipped: .env.local has neither AI_GATEWAY_API_KEY nor VERCEL_OIDC_TOKEN.",
      "Link the project and pull the environment, or add a key, then re-run `npx ai-startup setup`.",
    );
    record(context, id, title, "skipped", "no AI Gateway credential");
    return;
  }

  const progress = spinner("Asking AI Gateway which models this team can use");
  const result = await checkGatewayAccess(models, credential);
  if (!result.ok) {
    if (result.status === 401 || result.status === 403) {
      progress.stop(
        `AI Gateway rejected ${credential.key} from .env.local`,
        "warn",
      );
      log(
        credential.key === "VERCEL_OIDC_TOKEN"
          ? "Pulled OIDC tokens expire. Pull the Development environment again, then re-run setup."
          : "Check the key in the AI Gateway tab of the Vercel dashboard, then re-run setup.",
      );
      record(context, id, title, "skipped", "credential rejected");
      return;
    }
    progress.stop("Could not check AI Gateway model access", "warn");
    log(result.error, "quiet");
    record(context, id, title, "skipped", "could not check");
    return;
  }

  const { verdicts, account } = result.access;
  const [primary, ...fallbacks] = verdicts;
  const blockedFallbacks = fallbacks.filter(
    (verdict) =>
      verdict.status === "ineligible" || verdict.status === "missing",
  );
  const unsure = verdicts.filter((verdict) => verdict.status === "unknown");

  if (!primary) return;
  if (account !== "unavailable" && primary.status === "unknown") {
    progress.stop(`AI Gateway could not confirm ${primary.id}`, "warn");
    log(
      "Unknown is neither a yes nor a no; it usually clears on its own. Re-run setup to check again.",
    );
    record(context, id, title, "skipped", "could not confirm");
    return;
  }

  if (account === "unavailable" || primary.status !== "eligible") {
    await resolveBlockedAssistant(context, {
      id,
      title,
      verdicts,
      account,
      eligible: result.access.eligible,
      attempt,
    });
    return;
  }

  if (blockedFallbacks.length > 0) {
    progress.stop(`AI Gateway can serve ${primary.id}`, "warn");
    log(
      `These fallbacks are not available to this team, so if ${primary.id} is down the assistant has nothing to fall back to: ${blockedFallbacks.map(describeVerdict).join(", ")}. Remove them from agent/agent.ts or buy AI Gateway credits.`,
    );
    record(context, id, title, "done", "fallbacks unavailable");
    return;
  }
  progress.stop(
    fallbacks.length > 0
      ? `AI Gateway can serve ${primary.id} and its ${fallbacks.length === 1 ? "fallback" : `${fallbacks.length} fallbacks`}`
      : `AI Gateway can serve ${primary.id}`,
  );
  if (unsure.length > 0) {
    log(
      `AI Gateway could not confirm ${unsure.map((verdict) => verdict.id).join(", ")}; re-run setup to check again.`,
      "quiet",
    );
  }
  record(context, id, title, "done");
}

export async function stepConnectors(
  context: StepContext,
  state: ProjectState,
): Promise<void> {
  if (state.connections.length === 0) return;

  heading("Connectors");
  log(
    "Each service is created on your team and attached to this project together. The integrations page shows it as not configured until both are done.",
  );

  let existing: Connector[] = [];
  if (!context.dryRun) {
    const listing = await listConnectors(context.cwd, context.link);
    if (!listing.connectors) {
      // Without the team's real list every connector looks missing, and
      // creating them all again fails with a 409 or makes duplicates.
      failure(
        "Could not list this team's connectors, so none were created.",
        "Re-run setup once `vercel connect list --all-projects` works.",
      );
      const output = `${listing.result.stdout}\n${listing.result.stderr}`;
      log(output.trim().split("\n").slice(-4).join("\n"));
      for (const id of state.connections) {
        const connection = connectionCatalog[id];
        if (!connection) continue;
        record(
          context,
          `connect:${id}`,
          `Connector for ${connection.name}`,
          "failed",
          "could not list connectors",
        );
      }
      return;
    }
    existing = listing.connectors;
  }

  for (const id of state.connections) {
    const connection = connectionCatalog[id];
    if (!connection) continue;
    // The catalog is what the app authorizes and probes, and a mismatch on an
    // earlier run rewrote it to the real UID, so it is the one to look for.
    const expected =
      readCatalogConnectorUid(context.cwd, id) ?? `${id}/${state.connectName}`;
    const found = existing.find((connector) => connector.uid === expected);
    let uid: string | null = found?.uid ?? null;
    if (found) {
      if (context.link && found.projectIds.includes(context.link.projectId)) {
        success(`${connection.name}: connector ${expected} is attached`);
        record(
          context,
          `connect:${id}`,
          `Connector for ${connection.name}`,
          "already",
        );
        continue;
      }
      // Created on an earlier run, or by hand, and never attached: the
      // connector exists in the team but this project cannot use it yet.
      success(`${connection.name}: connector ${expected} already exists`);
      record(
        context,
        `connect:${id}`,
        `Connector for ${connection.name}`,
        "already",
      );
    } else {
      await createConnector(
        context,
        connection,
        state.connectName,
        new Set(existing.map((connector) => connector.uid)),
      );
      if (context.stopped) return;
      continue;
    }
    if (uid) await attachConnector(context, connection, uid);
    if (context.stopped) return;
  }
}

/**
 * `connect create` registers the connector with the team and stops there; the
 * project has to be attached separately or `getToken` fails for every user
 * and the page reports the service as not configured.
 */
async function attachConnector(
  context: StepContext,
  connection: Connection,
  uid: string,
  /** The create step already showed this command and the user approved it. */
  confirmed = false,
): Promise<void> {
  const link = context.link;
  if (!link) return;
  const argv = attachArgv(uid, link);
  if (!confirmed) {
    const action = await ask(context, {
      id: `attach:${connection.id}`,
      title: `Connect ${connection.name}`,
      detail: `Attaches ${uid} to this project so the integrations page can offer ${connection.name}. The connector already exists.`,
      command: formatCommand("vercel", argv),
      canSkip: true,
    });
    if (action === "quit") {
      record(
        context,
        `attach:${connection.id}`,
        `Attach ${connection.name} connector`,
        "stopped",
      );
      return;
    }
    if (action === "skip" || context.dryRun) {
      record(
        context,
        `attach:${connection.id}`,
        `Attach ${connection.name} connector`,
        "skipped",
      );
      return;
    }
  }
  const progress = spinner(`Attaching ${uid}`);
  const result = await run("vercel", argv, {
    cwd: context.cwd,
    timeoutMs: 60_000,
  });
  if (result.code !== 0) {
    progress.stop(`Could not attach ${uid}`, "failure");
    log(result.stderr.trim().split("\n").slice(-4).join("\n"));
    record(
      context,
      `attach:${connection.id}`,
      `Attach ${connection.name} connector`,
      "failed",
    );
    return;
  }
  progress.stop(`${connection.name} connector attached`);
  record(
    context,
    `attach:${connection.id}`,
    `Attach ${connection.name} connector`,
    "done",
  );
}

/**
 * A connector is created in a browser page that authenticates by session
 * cookie, not by the CLI's token, so the terminal being signed in proves
 * nothing about the tab that opens. `vercel` opens the default browser, which
 * is often a different profile than the one signed in to the right account, and
 * the page then answers `Not authorized` and the CLI waits until the setup code
 * expires. Neither message names the mismatch, so say it here.
 */
function browserSessionHint(
  result: RunResult,
  account: string | undefined,
): string | null {
  const output = `${result.stdout}\n${result.stderr}`;
  if (!/not authorized|forbidden|request expired/i.test(output)) return null;
  const who = account
    ? `\`${account}\``
    : "the account `vercel whoami` reports";
  return `That page authenticates as whoever the browser is signed in as. It has to be ${who}, with access to the linked team. If the tab showed "Not authorized" or nothing completed, sign in as that account, or paste the printed URL into a window or browser profile that already is, and retry.`;
}

/**
 * The UID of the connector a `vercel connect create` for this service made,
 * read from the platform. Only an unambiguous answer counts: a connector that
 * was already listed before the command ran says nothing about what it made,
 * and guessing would act on a UID the user never asked for. With no `before`
 * listing, only the expected UID counts.
 */
async function createdConnectorUid(
  context: StepContext,
  service: string,
  expected: string,
  before: ReadonlySet<string> | null,
): Promise<string | null> {
  const { connectors } = await listConnectors(context.cwd, context.link);
  const forService = (connectors ?? [])
    .map((connector) => connector.uid)
    .filter((uid) => uid.startsWith(`${service}/`));
  if (forService.includes(expected)) return expected;
  if (!before) return null;
  const made = forService.filter((uid) => !before.has(uid));
  return made.length === 1 ? (made[0] ?? null) : null;
}

/** Creates the connector and attaches it. One prompt covers both commands. */
async function createConnector(
  context: StepContext,
  connection: Connection,
  connectName: string,
  listed: ReadonlySet<string>,
): Promise<string | null> {
  // Customer-managed OAuth clients need a credentials file the user creates.
  let dataFile: string | undefined;
  const byo = connection.byoOAuth
    ? `${connection.name} is customer-managed: register an OAuth client at ${connection.oauthDocsUrl ?? "the provider's developer console"}, add ${CONNECT_REDIRECT_URI} as an allowed redirect URL, and save its clientId/clientSecret as JSON.`
    : undefined;

  const uid = `${connection.id}/${connectName}`;
  heading(`Connect ${connection.name}`);
  log(connection.description);
  if (byo) log(byo);
  if (connection.notes) {
    line();
    log(connection.notes, "quiet");
  }

  // Non-interactive runs have nobody to ask for a client secret, and a
  // connector created without one is worse than no connector.
  if (!context.dryRun && context.assumeYes && connection.byoOAuth) {
    skipped(
      `Skipped ${connection.name}`,
      "It needs a value only you can supply. SETUP.md has the command.",
    );
    record(
      context,
      `connect:${connection.id}`,
      `Connector for ${connection.name}`,
      "skipped",
      "needs input",
    );
    return null;
  }

  if (!context.dryRun && connection.byoOAuth) {
    const answer = await select({
      message: `Do you have an OAuth client JSON file for ${connection.name}?`,
      options: [
        { value: "yes", label: "Yes, I have the file" },
        {
          value: "later",
          label: "Not yet — skip this connector",
          hint: "the command is recorded in SETUP.md",
        },
      ],
    });
    if (answer === "later") {
      skipped(`Skipped ${connection.name}`);
      record(
        context,
        `connect:${connection.id}`,
        `Connector for ${connection.name}`,
        "skipped",
      );
      return null;
    }
    dataFile = await text({
      message: `Path to the ${connection.name} OAuth client JSON`,
      placeholder: `./${connection.id}-oauth.json`,
      validate: (value) =>
        existsSync(join(context.cwd, value)) || existsSync(value)
          ? undefined
          : "No file at that path.",
    });
  }

  const argv = [
    ...connectorArgv(connection, connectName, {
      dataFile:
        dataFile ??
        (context.dryRun && connection.byoOAuth
          ? `./${connection.id}-oauth.json`
          : undefined),
    }),
    ...scopeArgs(context.link),
  ];
  const attachCommand = context.link
    ? formatCommand("vercel", attachArgv(uid, context.link))
    : formatCommand("vercel", ["connect", "attach", uid, "--yes"]);

  log(
    `Creates a ${connection.name} connector named ${uid}. Attaches ${uid} to this project so the integrations page can offer ${connection.name}.`,
  );
  printCommand([formatCommand("vercel", argv), attachCommand]);
  const action = context.assumeYes
    ? context.dryRun
      ? "skip"
      : "run"
    : context.dryRun && !isInteractive()
      ? "skip"
      : await stepAction({
          message: "Run this step?",
          canSkip: true,
          dryRun: context.dryRun,
        });
  if (action === "quit") {
    record(
      context,
      `connect:${connection.id}`,
      `Connector for ${connection.name}`,
      "stopped",
    );
    return null;
  }
  if (action === "skip" || context.dryRun) {
    record(
      context,
      `connect:${connection.id}`,
      `Connector for ${connection.name}`,
      "skipped",
    );
    return null;
  }

  // A connector is the one step that routinely stalls on something outside the
  // terminal: a browser consent screen, an OAuth client that turns out to be
  // wrong, a product the team is not entitled to. So a failed or abandoned
  // attempt offers a way forward instead of ending the walkthrough.
  const expected =
    readCatalogConnectorUid(context.cwd, connection.id) ??
    `${connection.id}/${connectName}`;
  let result = await run("vercel", argv, {
    cwd: context.cwd,
    interactive: true,
    capture: true,
  });
  // The CLI can keep waiting on a browser flow that already finished, so a
  // cancelled or failed attempt is checked against what Vercel now has before
  // anything is recorded or retried.
  let found: string | null = null;
  while (result.code !== 0) {
    // Only the exact UID: a connector of the same service that existed
    // before this attempt says nothing about whether this one finished.
    found = await createdConnectorUid(context, connection.id, expected, null);
    if (found) {
      log(`${found} exists on Vercel, so the browser step did finish.`);
      break;
    }
    if (result.cancelled) {
      warn(`Stopped waiting for ${connection.name}.`);
    } else {
      failure(
        `Creating the ${connection.name} connector failed.`,
        result.missing
          ? "The Vercel CLI could not be started."
          : "The generated app still builds; the integration just stays unconfigured until this succeeds.",
      );
      const sessionHint = browserSessionHint(result, context.account);
      if (sessionHint) log(sessionHint);
    }

    // `--yes` has nobody to ask, and the remaining steps do not depend on
    // this connector, so it is recorded and the walkthrough carries on.
    if (context.assumeYes) {
      record(
        context,
        `connect:${connection.id}`,
        `Connector for ${connection.name}`,
        result.cancelled ? "skipped" : "failed",
        result.cancelled ? "cancelled" : "attempt failed",
      );
      return null;
    }

    const next = await select({
      message: `What should happen with ${connection.name}?`,
      options: [
        {
          value: "skip",
          label: "Skip it and carry on",
          hint: "the command goes to SETUP.md",
        },
        { value: "retry", label: "Try the same command again" },
        { value: "quit", label: "Stop the walkthrough here" },
      ],
      initialValue: "skip",
    });

    if (next === "skip") {
      record(
        context,
        `connect:${connection.id}`,
        `Connector for ${connection.name}`,
        "skipped",
        result.cancelled ? "cancelled" : "attempt failed",
      );
      return null;
    }
    if (next === "quit") {
      record(
        context,
        `connect:${connection.id}`,
        `Connector for ${connection.name}`,
        "stopped",
      );
      return null;
    }
    log("Runs the same command again.");
    printCommand(formatCommand("vercel", argv));
    result = await run("vercel", argv, {
      cwd: context.cwd,
      interactive: true,
      capture: true,
    });
  }

  // The printed UID is authoritative. It is usually `<service>/<name>`, but
  // not always, and a mismatch silently authorizes the wrong connector. The
  // CLI announces it on stderr, so both streams are searched; if a future
  // version announces it nowhere, the platform is asked instead. It is
  // compared with what the app's catalog names, which is what has to match.
  const printed =
    found ??
    parseConnectorUid(`${result.stdout}\n${result.stderr}`, connection.id) ??
    (await createdConnectorUid(context, connection.id, expected, listed));
  if (printed && printed !== expected) {
    // The app reads its connector UID from lib/integrations.ts, so left alone
    // both the page and the assistant would ask for a connector that does not
    // exist.
    if (writeCatalogConnectorUid(context.cwd, connection.id, printed)) {
      success(
        `${connection.name} connector created as ${printed}`,
        "lib/integrations.ts now names it.",
      );
      record(
        context,
        `connect:${connection.id}`,
        `Connector for ${connection.name}`,
        "done",
        `created as ${printed}, lib/integrations.ts updated`,
      );
    } else {
      warn(
        `Vercel created ${printed}, not ${expected}.`,
        `Set the ${connection.id} \`connector\` value in lib/integrations.ts to ${printed}, or the app keeps asking for a connector that does not exist.`,
      );
      record(
        context,
        `connect:${connection.id}`,
        `Connector for ${connection.name}`,
        "done",
        `UID mismatch: ${printed}, update lib/integrations.ts`,
      );
    }
    await attachConnector(context, connection, printed, true);
    return null;
  }
  if (!printed) {
    warn(
      `Could not confirm which ${connection.name} connector Vercel created.`,
      `Run \`vercel connect list\`, set the ${connection.id} \`connector\` value in lib/integrations.ts to the new UID, then attach it with \`vercel connect attach <uid>\`.`,
    );
    record(
      context,
      `connect:${connection.id}`,
      `Connector for ${connection.name}`,
      "failed",
      "create named no connector UID and none could be matched",
    );
    return null;
  }
  success(`${connection.name} connector created`);
  record(
    context,
    `connect:${connection.id}`,
    `Connector for ${connection.name}`,
    "done",
  );
  await attachConnector(context, connection, expected, true);
  return null;
}

/* -------------------------------------------------------------------------- */
/* Marketplace integrations (Stripe)                                          */

interface MarketplaceInstall {
  /** Step id, and the id recorded in the summary. */
  id: string;
  /** Integration slug for `vercel install`. */
  slug: string;
  /** Display name, e.g. "Stripe". */
  name: string;
  /** The variable the integration stores; its presence means "already done". */
  key: string;
  title: string;
  detail: string;
  /** What the app loses, and how to fill the gap by hand, if this is skipped. */
  skipHint: string;
}

const STRIPE_INSTALL: MarketplaceInstall = {
  id: "stripe-install",
  slug: "stripe",
  name: "Stripe",
  key: "STRIPE_SECRET_KEY",
  title: "Connect Stripe through the Vercel Marketplace",
  detail:
    "Opens the Stripe Marketplace flow. Create a Stripe sandbox for test-mode keys, or import your existing account for live ones; you accept Stripe's terms yourself. The integration stores STRIPE_SECRET_KEY on the project, and the next step pulls it into .env.local.",
  skipHint:
    "Set STRIPE_SECRET_KEY in .env.local from your Stripe dashboard to use billing.",
};

async function stepMarketplaceInstall(
  context: StepContext,
  install: MarketplaceInstall,
): Promise<void> {
  // Like Neon, the resource lands in the CLI's current scope unless the linked
  // team is named. `--no-env-pull` keeps the integration from overwriting
  // .env.local; the pull step that follows preserves the local-only keys.
  const title = `Connect ${install.name}`;
  const argv = [
    "install",
    install.slug,
    "--name",
    context.projectName,
    "--no-env-pull",
    ...scopeArgs(context.link),
  ];
  if (!context.dryRun) {
    const { keys } = await listEnv(context.cwd, "development");
    if (keys.includes(install.key)) {
      success(`${install.name}: ${install.key} is already on this project`);
      record(context, install.id, title, "already");
      return;
    }
  }
  const action = await ask(context, {
    id: install.id,
    title: install.title,
    detail: install.detail,
    command: formatCommand("vercel", argv),
    canSkip: true,
  });
  if (action === "quit") {
    record(context, install.id, title, "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    if (!context.dryRun) {
      skipped(`Skipped connecting ${install.name}`, install.skipHint);
    }
    record(context, install.id, title, "skipped");
    return;
  }
  const result = await run("vercel", argv, {
    cwd: context.cwd,
    interactive: true,
  });
  if (result.code !== 0) {
    if (result.cancelled) {
      warn(
        `Connecting ${install.name} was cancelled.`,
        `Set ${install.key} in .env.local yourself, or re-run setup to try again.`,
      );
    } else {
      failure(
        `\`vercel install ${install.slug}\` exited non-zero.`,
        `If the ${install.name} resource already exists, connect it to this project in the Vercel dashboard instead of creating a second one.`,
      );
    }
    record(
      context,
      install.id,
      title,
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : undefined,
    );
    return;
  }
  success(`${install.name} integration step completed`);
  record(context, install.id, title, "done");
}

/**
 * The product and webhook steps run `stripe`. As with `vercel`, a missing CLI
 * is offered as a named global install rather than a dead end.
 */
async function ensureStripeCli(
  context: StepContext,
  packageManager: string,
  stepId: string,
  stepTitle: string,
): Promise<boolean> {
  if (stripeInstalled()) return true;
  const [command, argv] = globalInstall(packageManager, "@stripe/cli");
  warn("The Stripe CLI is not on your PATH.");
  log(
    "This step runs `stripe`. Installing it globally is the only change made outside the project; `brew install stripe` is the alternative on macOS.",
  );
  printCommand(formatCommand(command, argv));
  const shouldInstall = context.assumeYes
    ? true
    : await confirm({
        message: "Install the Stripe CLI now?",
        initialValue: true,
      });
  if (!shouldInstall) {
    skipped(
      "Skipped installing the Stripe CLI.",
      "Install it yourself, then run `npx ai-startup setup` again.",
    );
    record(context, stepId, stepTitle, "skipped", "Stripe CLI declined");
    return false;
  }
  const progress = spinner(`Installing the Stripe CLI with ${command}`);
  const result = await run(command, argv, {
    cwd: context.cwd,
    timeoutMs: 5 * 60_000,
  });
  if (result.code !== 0) {
    progress.stop("Could not install the Stripe CLI", "failure");
    explainInstallFailure(result, command, "Stripe CLI");
    record(
      context,
      stepId,
      stepTitle,
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : "install failed",
    );
    return false;
  }
  if (!stripeInstalled()) {
    progress.stop("Installed, but `stripe` is still not on PATH", "warn");
    log(
      `${command} reported success; its global bin directory is not on this shell's PATH. Open a new terminal and run \`npx ai-startup setup\` again.`,
    );
    record(context, stepId, stepTitle, "failed", "installed but not on PATH");
    return false;
  }
  progress.stop("Stripe CLI installed");
  return true;
}

/** The key the Stripe CLI runs with. Read from the file, never from argv. */
function stripeKey(context: StepContext, stepId: string, stepTitle: string) {
  const key = readLocalEnv(context.cwd).STRIPE_SECRET_KEY;
  if (key && keyMode(key)) return key;
  if (!context.dryRun) {
    skipped(
      `Skipped: STRIPE_SECRET_KEY is ${key ? "not a Stripe secret key" : "not set in .env.local"}.`,
      "Connect Stripe and pull the Development environment first, then re-run `npx ai-startup setup`.",
    );
  }
  record(context, stepId, stepTitle, "skipped", "STRIPE_SECRET_KEY missing");
  return null;
}

function stripeFailed(result: RunResult, what: string) {
  failure(`\`stripe ${what}\` exited non-zero.`);
  const tail = result.stderr.trim().split("\n").slice(-4).join("\n");
  if (tail) log(tail);
}

async function stepStripeCatalog(
  context: StepContext,
  packageManager: string,
): Promise<void> {
  const id = "stripe-catalog";
  const title = "Create Stripe products and prices";
  heading("Create the Pro and Team products and prices in Stripe");
  log(
    "Each paid tier is one product with one monthly price. The price carries a lookup key the app resolves at runtime, so nothing here ends up hard-coded. A tier whose lookup key already exists is left alone.",
  );
  for (const tier of paidTiers) {
    const price = (tier.unitAmount / 100).toFixed(2);
    heading(tier.name);
    log(
      `Looks for an active price tagged ${tier.lookupKey}. If none exists, creates the ${tier.name} product and the $${price} monthly price.`,
    );
    printCommand([
      formatCommand("stripe", priceLookupArgv(tier)),
      formatCommand("stripe", productCreateArgv(tier)),
      formatCommand("stripe", priceCreateArgv(tier, "<product-id>")),
    ]);
  }
  if (context.dryRun) {
    if (!context.assumeYes && isInteractive()) {
      const action = await stepAction({
        message: "Run this step?",
        canSkip: true,
        dryRun: true,
      });
      if (action === "quit") {
        record(context, id, title, "stopped");
        return;
      }
    }
    record(context, id, title, "skipped");
    return;
  }
  const key = stripeKey(context, id, title);
  if (!key) return;
  if (keyMode(key) === "live") {
    warn(
      "STRIPE_SECRET_KEY is a live key.",
      "These products and prices will be created on your real Stripe account and can be sold immediately.",
    );
  }
  const action = context.assumeYes
    ? "run"
    : await stepAction({ message: "Run this step?", canSkip: true });
  if (action === "quit") {
    record(context, id, title, "stopped");
    return;
  }
  if (action === "skip") {
    record(context, id, title, "skipped");
    return;
  }
  if (!(await ensureStripeCli(context, packageManager, id, title))) return;

  const env = { STRIPE_API_KEY: key };
  for (const tier of paidTiers) {
    const progress = spinner(`${tier.name}: checking for ${tier.lookupKey}`);
    const lookup = await run("stripe", priceLookupArgv(tier), {
      cwd: context.cwd,
      env,
      timeoutMs: 60_000,
    });
    if (lookup.code !== 0) {
      progress.stop(`${tier.name}: could not query Stripe`, "failure");
      stripeFailed(lookup, "prices list");
      record(context, id, title, "failed", tier.id);
      return;
    }
    const existing = firstListedId(lookup.stdout);
    if (existing) {
      progress.stop(
        `${tier.name}: price ${existing} already carries ${tier.lookupKey}`,
      );
      record(context, `${id}:${tier.id}`, `${tier.name} price`, "already");
      continue;
    }
    progress.update(`${tier.name}: creating product`);
    const product = await run("stripe", productCreateArgv(tier), {
      cwd: context.cwd,
      env,
      timeoutMs: 60_000,
    });
    const productId = product.code === 0 ? objectId(product.stdout) : null;
    if (!productId) {
      progress.stop(`${tier.name}: product was not created`, "failure");
      stripeFailed(product, "products create");
      record(context, `${id}:${tier.id}`, `${tier.name} price`, "failed");
      return;
    }
    progress.update(`${tier.name}: creating monthly price`);
    const price = await run("stripe", priceCreateArgv(tier, productId), {
      cwd: context.cwd,
      env,
      timeoutMs: 60_000,
    });
    const priceId = price.code === 0 ? objectId(price.stdout) : null;
    if (!priceId) {
      progress.stop(`${tier.name}: price was not created`, "failure");
      stripeFailed(price, "prices create");
      log(
        `Product ${productId} exists without a price. Re-running this step creates the price; delete the product in Stripe if you would rather start over.`,
      );
      record(context, `${id}:${tier.id}`, `${tier.name} price`, "failed");
      return;
    }
    progress.stop(
      `${tier.name}: ${priceId} created with lookup key ${tier.lookupKey}`,
    );
    record(context, `${id}:${tier.id}`, `${tier.name} price`, "done", priceId);
  }
}

/**
 * Two secrets, two places. `stripe listen` forwards events to a dev server and
 * signs them with its own secret, which goes in .env.local. The hosted endpoint
 * for the deployed app is registered with Stripe once and its secret, returned
 * only at creation, is piped to Vercel.
 */
async function stepStripeWebhook(
  context: StepContext,
  packageManager: string,
  deploys: boolean,
): Promise<void> {
  const id = "stripe-webhook";
  const title = "Stripe webhook secrets";
  heading("Create the Stripe webhook endpoints");
  log(
    `Subscription changes reach the app at ${WEBHOOK_PATH}. Locally, run \`${formatCommand("stripe", listenForwardArgv())}\` beside \`dev\`; this step stores that listener's signing secret in .env.local.${deploys ? " It then registers a hosted endpoint on the linked project's production domain and stores its secret on Vercel for Preview and Production." : ""}`,
  );
  showCommand(
    "Prints the signing secret that `stripe listen` uses for local events, so it can be saved in .env.local. The value is not shown.",
    formatCommand("stripe", listenSecretArgv),
  );
  if (deploys) {
    showCommand(
      "Registers a Stripe webhook that POSTs subscription events to the deployed app.",
      formatCommand(
        "stripe",
        webhookEndpointArgv(`https://<production-domain>${WEBHOOK_PATH}`),
      ),
    );
    showCommand(
      "Stores that endpoint's signing secret on Vercel for Production. The same value is stored for Preview, and it is not printed.",
      formatCommand(
        "vercel",
        envAddArgv("STRIPE_WEBHOOK_SECRET", "production", true, context.link),
      ),
    );
  }
  if (context.dryRun) {
    if (!context.assumeYes && isInteractive()) {
      const action = await stepAction({
        message: "Run this step?",
        canSkip: true,
        dryRun: true,
      });
      if (action === "quit") {
        record(context, id, title, "stopped");
        return;
      }
    }
    record(context, id, title, "skipped");
    return;
  }
  const key = stripeKey(context, id, title);
  if (!key) return;
  const action = context.assumeYes
    ? "run"
    : await stepAction({ message: "Run this step?", canSkip: true });
  if (action === "quit") {
    record(context, id, title, "stopped");
    return;
  }
  if (action === "skip") {
    record(context, id, title, "skipped");
    return;
  }
  if (!(await ensureStripeCli(context, packageManager, id, title))) return;
  const env = { STRIPE_API_KEY: key };

  const local = readLocalEnv(context.cwd).STRIPE_WEBHOOK_SECRET;
  if (isWebhookSecret(local)) {
    success("Local webhook secret is already in .env.local");
    record(context, `${id}:local`, "Local webhook secret", "already");
  } else {
    const progress = spinner("Reading the `stripe listen` signing secret");
    const result = await run("stripe", listenSecretArgv, {
      cwd: context.cwd,
      env,
      timeoutMs: 60_000,
    });
    const secret = result.code === 0 ? listenSecret(result.stdout) : null;
    if (!secret) {
      progress.stop("Could not read the local signing secret", "failure");
      stripeFailed(result, "listen --print-secret");
      record(context, `${id}:local`, "Local webhook secret", "failed");
      return;
    }
    writeLocalEnv(context.cwd, "STRIPE_WEBHOOK_SECRET", secret);
    progress.stop("STRIPE_WEBHOOK_SECRET written to .env.local (not printed)");
    record(context, `${id}:local`, "Local webhook secret", "done");
  }

  if (!deploys || !context.link) return;

  const { keys } = await listEnv(context.cwd, "production");
  if (keys.includes("STRIPE_WEBHOOK_SECRET")) {
    success("Stripe: STRIPE_WEBHOOK_SECRET is already set for Production");
    record(context, `${id}:hosted`, "Hosted webhook endpoint", "already");
    return;
  }
  // The domain exists from the moment the project is created, so the endpoint
  // can be registered before the first deployment. Stripe accepts a URL that is
  // not yet live. Only when the lookup fails is the user asked; the
  // `<project>.vercel.app` guess is a default to confirm, not a fact.
  const domain = await productionDomain(context.cwd, context.link);
  let origin: string;
  if (domain) {
    origin = `https://${domain}`;
    log(`Production domain of the linked project: ${domain}`);
  } else {
    const fallback = `https://${context.link.projectName ?? "your-app"}.vercel.app`;
    const answer = context.assumeYes
      ? fallback
      : await text({
          message: "Public URL of the deployed app",
          placeholder: fallback,
          hint: "could not read the project's domains; the production origin Stripe should send events to",
          validate: (value) =>
            /^https:\/\/[^/\s]+$/.test(value.trim() || fallback)
              ? undefined
              : "An https:// origin without a path.",
        });
    origin = answer.trim() || fallback;
  }
  const url = `${origin.replace(/\/$/, "")}${WEBHOOK_PATH}`;
  const argv = webhookEndpointArgv(url);
  log(`Registers the hosted endpoint at ${url}.`);
  printCommand(formatCommand("stripe", argv));
  const progress = spinner("Registering the hosted webhook endpoint");
  const created = await run("stripe", argv, {
    cwd: context.cwd,
    env,
    timeoutMs: 60_000,
  });
  const secret = created.code === 0 ? endpointSecret(created.stdout) : null;
  if (!secret) {
    progress.stop("The webhook endpoint was not created", "failure");
    stripeFailed(created, "webhook_endpoints create");
    record(context, `${id}:hosted`, "Hosted webhook endpoint", "failed");
    return;
  }
  progress.update("Storing STRIPE_WEBHOOK_SECRET on Vercel");
  for (const environment of ["preview", "production"]) {
    const stored = await addEnv(
      context.cwd,
      context.link,
      "STRIPE_WEBHOOK_SECRET",
      secret,
      environment,
      true,
    );
    if (stored.code !== 0) {
      progress.stop(`Could not store the secret for ${environment}`, "failure");
      log(
        `The endpoint ${objectId(created.stdout) ?? ""} exists in Stripe. Roll its secret in the Stripe dashboard and add it as STRIPE_WEBHOOK_SECRET yourself.`,
      );
      record(
        context,
        `${id}:hosted`,
        "Hosted webhook endpoint",
        "failed",
        environment,
      );
      return;
    }
  }
  progress.stop(
    `Webhook endpoint registered for ${url}; secret stored for Preview and Production`,
  );
  record(context, `${id}:hosted`, "Hosted webhook endpoint", "done", url);
}

/**
 * Uploads what a deployed app needs. The local auth secret is deliberately not
 * reused: a fresh one is minted per environment and piped to Vercel, so the
 * value never reaches argv, the terminal, or this process's output.
 */
async function stepUploadEnv(context: StepContext): Promise<void> {
  // Replacing an existing secret signs out every user of that environment, so
  // only environments without one get a fresh value.
  let environments = ["preview", "production"];
  if (!context.dryRun) {
    const present = await Promise.all(
      environments.map(async (environment) =>
        (await listEnv(context.cwd, environment)).keys.includes(
          "BETTER_AUTH_SECRET",
        ),
      ),
    );
    environments = environments.filter((_, index) => !present[index]);
    if (environments.length === 0) {
      success("BETTER_AUTH_SECRET is already set for Preview and Production");
      record(context, "env-upload", "Store deployment secrets", "already");
      return;
    }
  }
  const action = await ask(context, {
    id: "env-upload",
    title: "Store deployment secrets on Vercel",
    detail:
      "Generates a fresh BETTER_AUTH_SECRET for Preview and for Production and pipes each to Vercel. Your local secret is not uploaded, and no value is printed. BETTER_AUTH_URL is deliberately left unset so the app uses the platform hostname.",
    command: formatCommand(
      "vercel",
      envAddArgv("BETTER_AUTH_SECRET", "preview", true, context.link),
    ),
    canSkip: true,
  });
  if (action === "quit") {
    record(context, "env-upload", "Store deployment secrets", "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    record(context, "env-upload", "Store deployment secrets", "skipped");
    return;
  }

  for (const environment of environments) {
    const progress = spinner(`Setting BETTER_AUTH_SECRET for ${environment}`);
    const result = await addEnv(
      context.cwd,
      context.link,
      "BETTER_AUTH_SECRET",
      randomBytes(32).toString("hex"),
      environment,
      true,
    );
    if (result.code !== 0) {
      progress.stop(`Could not set the ${environment} secret`, "failure");
      record(
        context,
        "env-upload",
        "Store deployment secrets",
        "failed",
        environment,
      );
      return;
    }
    progress.stop(`BETTER_AUTH_SECRET set for ${environment}`);
  }
  record(context, "env-upload", "Store deployment secrets", "done");
}

async function stepDeploy(context: StepContext): Promise<void> {
  const action = await ask(context, {
    id: "deploy",
    title: "Deploy a preview",
    detail:
      "A brand-new Vercel project makes its first deployment Production even without --prod, so this one lands on the project's production domain and every later run is a preview. Click through it before you point anyone at it.",
    command: formatCommand("vercel", ["deploy", ...scopeArgs(context.link)]),
    canSkip: true,
  });
  if (action === "quit") {
    record(context, "deploy", "Deploy a preview", "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    record(context, "deploy", "Deploy a preview", "skipped");
    return;
  }

  const inventory = spinner("Checking what would be uploaded");
  const dry = await run(
    "vercel",
    ["deploy", "--dry", "--json", ...scopeArgs(context.link)],
    {
      cwd: context.cwd,
      timeoutMs: 180_000,
    },
  );
  if (dry.code !== 0) {
    inventory.stop("Could not compute the upload inventory", "warn");
  } else {
    const leaked = uploadedEnvFiles(dry.stdout);
    if (leaked === null) {
      inventory.stop("Could not read the upload inventory", "warn");
    } else if (leaked.length > 0) {
      inventory.stop("Refusing to deploy", "failure");
      failure(
        `The upload inventory includes ${leaked.join(", ")}.`,
        "Fix .vercelignore before deploying; nothing was uploaded.",
      );
      record(
        context,
        "deploy",
        "Deploy a preview",
        "failed",
        "env file in inventory",
      );
      return;
    } else {
      inventory.stop("Upload inventory has no local environment files");
    }
  }

  const progress = spinner("Deploying to Vercel (this takes a few minutes)");
  const result = await run("vercel", ["deploy", ...scopeArgs(context.link)], {
    cwd: context.cwd,
    timeoutMs: 20 * 60_000,
  });
  if (result.code !== 0) {
    progress.stop("Deployment failed", "failure");
    log(result.stderr.trim().split("\n").slice(-8).join("\n"));
    record(context, "deploy", "Deploy a preview", "failed");
    return;
  }
  const url = deploymentUrl(result.stdout);
  progress.stop(url ? `Deployed: ${url}` : "Deployed");
  record(context, "deploy", "Deploy a preview", "done", url ?? undefined);
}

/* -------------------------------------------------------------------------- */

export async function runWalkthrough(
  options: WalkthroughOptions,
): Promise<StepOutcome[]> {
  const context: StepContext = {
    cwd: options.state.root,
    assumeYes: options.assumeYes,
    dryRun: options.dryRun,
    outcomes: [],
    projectName: options.state.projectName,
    stopped: false,
    link: null,
  };

  if (options.dryRun) {
    info(
      "Dry run",
      "Each step asks before continuing. Nothing is executed and nothing is provisioned.",
    );
  }

  const ready = await stepPreflight(context, options.state.packageManager);
  if (context.stopped || (!ready && !options.dryRun)) return context.outcomes;

  const billing = options.state.features.includes("billing");
  const deploys = options.state.features.includes("deploy");

  const linked = await stepLink(context);
  if (context.stopped) return context.outcomes;

  if (linked || options.dryRun) {
    await stepNeon(context);
    if (context.stopped) return context.outcomes;
    if (billing) {
      await stepMarketplaceInstall(context, STRIPE_INSTALL);
      if (context.stopped) return context.outcomes;
    }
    await stepPullEnv(context);
    if (context.stopped) return context.outcomes;
  } else {
    warn(
      "Skipping the Vercel steps.",
      "Without a linked project the database, connectors, and deployment steps have nowhere to go.",
    );
  }

  await stepDbPush(context, options.state.packageManager);
  if (context.stopped) return context.outcomes;

  if (options.state.features.includes("eve-agent")) {
    await stepGatewayModels(context);
    if (context.stopped) return context.outcomes;
  }

  // The Stripe CLI needs only the key in .env.local, so these run with or
  // without a linked project; only the hosted endpoint needs the link.
  if (billing) {
    await stepStripeCatalog(context, options.state.packageManager);
    if (context.stopped) return context.outcomes;
    await stepStripeWebhook(
      context,
      options.state.packageManager,
      deploys && (linked || options.dryRun),
    );
    if (context.stopped) return context.outcomes;
  }

  if (linked || options.dryRun) {
    await stepConnectors(context, options.state);
    if (context.stopped) return context.outcomes;
    if (deploys) {
      await stepUploadEnv(context);
      if (context.stopped) return context.outcomes;
      await stepDeploy(context);
    }
  }

  return context.outcomes;
}

export function printOutcomes(outcomes: StepOutcome[]) {
  if (outcomes.length === 0) return;
  const symbols: Record<StepStatus, string> = {
    done: "done",
    already: "already set up",
    skipped: "skipped",
    failed: "FAILED",
    stopped: "stopped here",
  };
  note(
    "Setup summary",
    outcomes
      .map(
        (outcome) =>
          `${outcome.title.padEnd(38)} ${symbols[outcome.status]}${outcome.detail ? ` (${outcome.detail})` : ""}`,
      )
      .join("\n"),
  );
  const unfinished = outcomes.filter(
    (outcome) => outcome.status === "skipped" || outcome.status === "failed",
  );
  if (unfinished.length > 0) {
    line();
    log("Still to do — re-run `npx ai-startup setup` at any time:");
    for (const outcome of unfinished) bullet(outcome.title);
  }
}
