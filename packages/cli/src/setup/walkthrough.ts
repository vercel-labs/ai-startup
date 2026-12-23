// Interactive setup describes each change and offers the commands for review.
// Every step checks existing state so the user can stop and resume safely.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import type { Connection } from "@ai-startup/feature-kit";
import {
  formatPrice,
  formatTokens,
  planIds,
  plans,
} from "../../templates/features/billing/lib/billing/plans.ts";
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
import { features as featureCatalog } from "../catalog/features.ts";
import { type PlannedSetupStep, setupPlan } from "../engine/plan.ts";
import {
  bullet,
  deploymentResult,
  failure,
  heading,
  info,
  integrationResult,
  log,
  command as printCommand,
  setupStep,
  setupSummary,
  skipped,
  spinner,
  success,
  table,
  warn,
  withProgress,
} from "../tui/output.ts";
import {
  confirm,
  isInteractive,
  PromptCancelledError,
  previewSetup,
  reviewSetup,
  select,
  stepAction,
  text,
} from "../tui/prompt.ts";
import type { PreviewStep, SetupAction, SetupProgress } from "../tui/setup.ts";
import { promptVercelAccount, signupUrl, teamUrl } from "./account.ts";
import {
  databaseEnvironment,
  databaseIssue,
  dependenciesInstalled,
  deploymentDatabaseIssue,
  hasProbe,
  neonConnectionProblem,
  probeDatabase,
  probeHint,
  schemaVersion,
} from "./database.ts";
import { syncDevelopment } from "./environment.ts";
import {
  blockedByPlan,
  checkGatewayAccess,
  describeVerdict,
  FREE_TIER_MODELS_URL,
  FREE_TIER_PREFERENCE,
  gatewayCredential,
  type ModelVerdict,
  pickModels,
  readAgentModels,
  writeAgentModels,
} from "./gateway.ts";
import {
  type HostedReadiness,
  hostedReadiness,
  hostedReadinessDetail,
} from "./readiness.ts";
import { connectGitHubDeployments } from "./github.ts";
import { repositoryRoot, runSchemaPush, runVercelInteractive } from "./link.ts";
import {
  cliCommand,
  formatCommand,
  openBrowser,
  type RunResult,
  run,
  which,
} from "./process.ts";
import { atomicWrite, lockSetup, Progress, SetupError } from "./progress.ts";
import {
  endpointSecret,
  firstListedId,
  isWebhookSecret,
  keyMode,
  listenSecret,
  objectId,
  parseStripeJson,
  readLocalEnv,
  stripeInstalled,
  writeLocalEnv,
} from "./stripe.ts";
import {
  addEnv,
  attachArgv,
  type Connector,
  deploymentTarget,
  deploymentUrl,
  envAddArgv,
  integrationStatus,
  listConnectors,
  listEnv,
  type ProjectLink,
  parseConnectorUid,
  productionDomain,
  projectIssue,
  readCatalogConnectorUid,
  readProjectLink,
  scopeArgs,
  teamInstallation,
  uploadedEnvFiles,
  vercelCompatibility,
  vercelInstalled,
  vercelTeamStatus,
  whoami,
  writeCatalogConnectorUid,
} from "./vercel.ts";

export type StepStatus =
  | "done"
  | "already"
  | "skipped"
  | "failed"
  | "blocked"
  | "waiting"
  | "stopped";

export interface AgentOptions {
  wait: boolean;
  open: boolean;
  allowDeploy: boolean;
  allowLiveStripe: boolean;
  oauthFile?: string;
}
export interface Handoff {
  kind: "browser" | "approval" | "agent";
  instructions: string;
  browserOpened?: boolean;
  url?: string;
  signupUrl?: string;
  check?: string;
  project?: string;
  teamId?: string;
}

export interface StepOutcome {
  id: string;
  title: string;
  status: StepStatus;
  detail?: string;
  action?: Handoff;
  warning?: string;
  target?: "production" | "preview" | "unknown";
  deployOnPush?: string;
  readiness?: HostedReadiness;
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
    if (
      !parsed ||
      typeof parsed.projectName !== "string" ||
      !/^[a-z0-9-]+$/.test(parsed.projectName) ||
      !["pnpm", "npm", "bun", "yarn"].includes(
        parsed.packageManager ?? "npm",
      ) ||
      ![parsed.features ?? [], parsed.connections ?? []].every(
        (value) =>
          Array.isArray(value) &&
          value.every((item) => typeof item === "string"),
      )
    )
      return null;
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
  /** Only set after an approved initial push during interactive create. */
  github?: string;
  /** Interactive create already offered the setup review. */
  reviewed?: boolean;
  verbose?: boolean;
  state: ProjectState;
  /** Accept every step without asking. Still never invents credentials. */
  assumeYes: boolean;
  /** Skip anything that provisions or deploys. */
  dryRun: boolean;
  skipInstall?: boolean;
  agent?: AgentOptions;
}

interface StepContext {
  preview?: PreviewStep[];
  verbose?: boolean;
  cwd: string;
  assumeYes: boolean;
  dryRun: boolean;
  progress?: Progress;
  outcomes: StepOutcome[];
  plan?: PlannedSetupStep[];
  agent?: AgentOptions;
  stopped: boolean;
  /** Name for the Vercel project and the resources provisioned into it. */
  projectName: string;
  /** Who the terminal is signed in as, once preflight has asked. */
  account?: string;
  /** The linked project, once the link step has found or made one. */
  link: ProjectLink | null;
  canOfferGit?: boolean;
}

/* -------------------------------------------------------------------------- */

function display(
  context: StepContext,
  active: string,
): SetupProgress | undefined {
  if (!isInteractive() || context.assumeYes || !context.plan) return;
  return {
    review: {
      name: context.link?.projectName ?? context.projectName,
      steps: context.plan,
    },
    outcomes: context.outcomes,
    active,
  };
}

async function ask(
  context: StepContext,
  options: SetupAction & { id: string; canSkip: boolean },
): Promise<"run" | "skip" | "quit"> {
  const progress = display(context, options.id);
  if (progress) {
    const browser =
      options.browser ??
      context.plan?.find((step) => step.id === options.id)?.interactive;
    if (context.preview) {
      context.preview.push({ ...options, browser });
      return "skip";
    }
    return stepAction({
      message: "Run this step?",
      canSkip: options.canSkip,
      progress,
      step: {
        ...options,
        browser,
        collapseCommands:
          !context.verbose &&
          (options.collapseCommands ?? Array.isArray(options.command)),
      },
    });
  }
  setupStep(options);
  // Piped previews still print all commands and never execute them.
  if (context.dryRun) return "skip";
  if (context.assumeYes) return "run";
  return stepAction({
    message: "Run this step?",
    canSkip: options.canSkip,
    dryRun: context.dryRun,
  });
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
  const planned = context.plan?.find((step) => step.id === id);
  if (
    context.agent &&
    !context.dryRun &&
    status === "skipped" &&
    id !== "gateway-models"
  )
    status = "blocked";
  context.outcomes.push({
    id,
    title: planned?.title ?? title,
    status,
    detail: reason,
  });
  context.progress?.record(id, status);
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
  if (context.preview) {
    await ask(context, {
      id: "preflight",
      title: "Install the Vercel CLI",
      detail: "Install the CLI globally to link and deploy this project.",
      command: formatCommand(command, argv),
      canSkip: true,
    });
    record(context, "preflight", "Vercel CLI available", "skipped");
    return true;
  }
  warn("The Vercel CLI is not on your PATH.");
  log(
    "The rest of the walkthrough runs `vercel`. Installing it globally is the only change made outside the project.",
  );
  printCommand(formatCommand(command, argv));

  if (context.dryRun) {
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
    if (!context.preview) success("Vercel CLI is installed");
    record(context, "preflight", "Vercel CLI available", "done");
    return true;
  }
  if (context.agent && !context.dryRun) {
    handoff(context, "preflight", {
      kind: "agent",
      instructions: "Make the Vercel CLI available on PATH and resume.",
    });
    return false;
  }
  const installed = await ensureVercelCli(context, packageManager);
  // A dry run already recorded this step. A real install has not.
  if (installed && !context.dryRun) {
    record(context, "preflight", "Vercel CLI available", "done");
  }
  return installed;
}

// Check the active session before offering either account flow.
async function ensureSignedIn(context: StepContext): Promise<boolean> {
  const probe = spinner(
    "Checking Vercel authentication",
    false,
    display(context, "vercel-link"),
  );
  const user = await whoami(context.cwd);
  if (user) {
    context.account = user;
    probe.stop(`Signed in to Vercel as ${user}`);
    return true;
  }
  if (user === undefined) {
    probe.stop("Could not verify your Vercel account", "warn");
    // Unattended setup still reports the remaining skipped local steps.
    if (context.assumeYes && !context.agent) {
      record(
        context,
        "vercel-link",
        "Link a Vercel project",
        "skipped",
        "account unverified",
      );
      return false;
    }
    const instructions =
      "Check connectivity and Vercel CLI authentication, then retry vercel whoami. Do not start a new signup.";
    if (!context.agent) throw new SetupError(instructions);
    handoff(context, "vercel-link", {
      kind: "agent",
      instructions,
      check: "vercel-whoami",
    });
    return false;
  }
  probe.stop("Not signed in to Vercel", "warn");
  if (context.agent) {
    handoff(context, "vercel-link", {
      kind: "browser",
      signupUrl,
      instructions:
        "Offer sign-in, account creation or finishing later. For an existing account start vercel login. For a new account use vercel signup --email with the user's chosen email, or open signupUrl for private entry and run vercel login afterward. Let the user complete verification and plan selection in the browser. Verify vercel whoami and resume setup.",
      check: "vercel-whoami",
    });
    return false;
  }
  const result = context.assumeYes
    ? undefined
    : await promptVercelAccount(context.cwd, display(context, "vercel-link"));
  if (!result) {
    record(
      context,
      "vercel-link",
      "Link a Vercel project",
      context.assumeYes ? "skipped" : "stopped",
      "not signed in",
    );
    return false;
  }
  if (result.code !== 0) {
    if (result.cancelled) warn("Vercel authentication was cancelled.");
    else
      failure(
        "Vercel authentication did not complete. If your account was created, choose Sign in when you resume.",
      );
    record(
      context,
      "vercel-link",
      "Link a Vercel project",
      result.cancelled ? "skipped" : "failed",
      result.cancelled ? "cancelled" : undefined,
    );
    return false;
  }
  // A browser flow can exit 0 when abandoned, so only
  // `whoami` can say whether it worked.
  const signedIn = await withProgress(
    "Verifying Vercel sign-in",
    whoami(context.cwd),
    display(context, "vercel-link"),
  );
  if (signedIn === undefined)
    throw new SetupError(
      "Could not verify Vercel sign-in. Check your connection and resume setup.",
    );
  if (!signedIn) {
    warn(
      "Still not signed in to Vercel. If your account was created, choose Sign in when you resume.",
    );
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
  if (
    !context.dryRun &&
    !(await withProgress(
      "Checking Vercel CLI compatibility",
      vercelCompatibility(context.cwd),
    ))
  ) {
    const issue = "Update Vercel CLI. Setup requires install --no-env-pull.";
    failure(issue);
    record(context, "vercel-link", "Verify Vercel CLI", "failed", issue);
    return false;
  }
  const existing = readProjectLink(context.cwd);
  if (
    !existing &&
    !context.dryRun &&
    (existsSync(join(context.cwd, ".vercel/project.json")) ||
      context.progress?.data.project)
  ) {
    throw new SetupError(
      "The saved Vercel link is missing or invalid. Restore it before running setup.",
    );
  }
  if (existing) {
    if (!context.dryRun) {
      const issue = await withProgress(
        "Verifying Vercel project and team",
        projectIssue(context.cwd, existing, false),
      );
      if (issue) throw new SetupError(issue);
      context.progress?.bind(existing);
    }
    context.link = existing;
    context.canOfferGit = true;
    if (!context.preview)
      success(`Linked to ${existing.projectName ?? existing.projectId}`);
    record(context, "vercel-link", "Link a Vercel project", "already");
    return true;
  }
  if (!existing && !context.dryRun && (context.agent || !context.assumeYes)) {
    const teams = await withProgress(
      "Checking Vercel teams",
      vercelTeamStatus(context.cwd),
      display(context, "vercel-link"),
    );
    if (teams === "empty") {
      const instructions =
        "You're signed in, but Vercel lists no teams. Finish account setup in the dashboard or accept your team invitation.";
      if (context.agent) {
        handoff(context, "vercel-link", {
          kind: "browser",
          url: teamUrl,
          instructions:
            instructions +
            " Recheck vercel teams ls --json before linking. Do not restart signup or create a paid team.",
          check: "vercel-teams",
        });
      } else {
        warn(instructions, "Resume setup once your team is available.");
        log(teamUrl);
        record(context, "vercel-link", "Link a Vercel project", "stopped");
      }
      return false;
    }
    if (teams === "unknown" && context.agent) {
      handoff(context, "vercel-link", {
        kind: "agent",
        instructions:
          "Could not verify team access. Check vercel teams ls --json and retry before linking. Do not restart signup.",
        check: "vercel-teams",
      });
      return false;
    }
  }
  if (context.agent && !context.dryRun) {
    handoff(context, "vercel-link", {
      kind: "agent",
      instructions:
        "Resolve the intended team with vercel teams ls --json. Confirm any ambiguity, then run vercel link --yes --project <name> --scope <slug> and resume setup.",
    });
    return false;
  }
  const signedIn = context.account
    ? `Signed in as ${context.account}. `
    : "Uses the account this terminal is signed in as. ";
  // Without `--project`, `vercel link` proposes the directory name, which
  // need not match the name chosen when the app was generated.
  const argv = [
    "link",
    "--project",
    context.projectName,
    ...(context.assumeYes && !context.dryRun ? ["--yes"] : []),
  ];
  let repo = repositoryRoot(context.cwd);
  if (repo && repo !== context.cwd && !context.dryRun) {
    if (context.assumeYes)
      throw new SetupError(
        "This app is inside another Git repository. Run interactive setup to choose the repository.",
      );
    const choice = await select({
      message: "Git repository for this app",
      options: [
        {
          value: "standalone",
          label: "Create a standalone repository",
          hint: "Run git init here. Keep deployments separate from the parent repository.",
        },
        {
          value: "parent",
          label: `Use ${basename(repo)}`,
          hint:
            "Use the parent repository. Track the app and set its Vercel Root Directory to " +
            relative(repo, context.cwd) +
            ".",
        },
        {
          value: "skip",
          label: "Skip linking for now",
          hint: "Keep local files and pause before connecting Git or Vercel.",
        },
      ],
    });
    if (choice === "skip") {
      record(context, "vercel-link", "Link a Vercel project", "stopped");
      return false;
    }
    if (choice === "standalone") {
      const init = await run("git", ["init", "-q"], {
        cwd: context.cwd,
        timeoutMs: 15000,
      });
      repo = repositoryRoot(context.cwd);
      if (init.code !== 0 || repo !== context.cwd)
        throw new SetupError(
          "Could not initialize a standalone Git repository.",
        );
    }
  }
  const subdirectory = repo && relative(repo, context.cwd);
  const action = await ask(context, {
    id: "vercel-link",
    title: "Link a Vercel project",
    detail: `${signedIn}Creates or links ${context.projectName} for your database, connectors and deployments.`,
    aside:
      repo && subdirectory
        ? `Git deployments use the parent repository (${basename(repo)}). Set the Vercel Root Directory to ${subdirectory} for this app.`
        : undefined,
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
  // Some versions of link also pull credentials. Keep our approved sync separate.
  const local = join(context.cwd, ".env.local");
  const previous = existsSync(local) ? readFileSync(local, "utf8") : undefined;
  const result = await runVercelInteractive(
    context.cwd,
    argv,
    !context.assumeYes,
  ).finally(() => {
    if (
      previous !== undefined &&
      (!existsSync(local) || readFileSync(local, "utf8") !== previous)
    )
      atomicWrite(local, previous);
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
  const issue = await withProgress(
    "Verifying Vercel project and team",
    projectIssue(context.cwd, link, false),
  );
  if (issue) throw new SetupError(issue);
  context.progress?.bind(link);
  context.link = link;
  // A native prompt may already have been declined. Never ask twice.
  context.canOfferGit = "gitPromptShown" in result && !result.gitPromptShown;
  success(`Linked to ${link.projectName ?? link.projectId}`);
  record(context, "vercel-link", "Link a Vercel project", "done");
  return true;
}

// A handoff is a resumable state, never a pending provider write.
function handoff(context: StepContext, id: string, action: Handoff) {
  context.stopped = true;
  const planned = context.plan?.find(
    (step) => step.id === id || step.id.startsWith(`${id}:`),
  );
  const title = planned?.title ?? id;
  id = planned?.id ?? id;
  info(title, action.instructions);
  if (action.url) log(action.url);
  context.outcomes.push({ id, title, status: "waiting", action });
}

async function marketplaceInstructions(
  cwd: string,
  link: ProjectLink,
  slug: "neon" | "stripe",
  status: Awaited<ReturnType<typeof integrationStatus>>,
) {
  const name = slug === "neon" ? "Neon" : "Stripe";
  if (status === "unknown")
    return `Could not verify this project's ${name} resources. Check Vercel access and retry the scoped resource list. Do not provision another resource.`;
  if (status === "connected")
    return `${name} is already connected. Check its Development settings and variable names, then resume setup. Do not create another resource.`;

  const installation = await teamInstallation(cwd, link, slug);
  if (installation === "unknown")
    return `Verify the team's ${name} installation with vercel integration installations --json --scope ${link.orgId} before provisioning. Check access and CLI support if unavailable.`;
  if (installation === "multiple")
    return `Resolve which ${name} installation to use on the linked team before provisioning. Ask only if the choice is ambiguous.`;
  if (installation === "review-plan")
    return "The team already has Neon and its plan is not confirmed Free. Check billing and resolve the team or plan choice with the user. Do not change the team's plan or create a billable database.";

  const plan =
    slug === "neon"
      ? "Specify --billing-plan with the verified Free plan ID for a new Development database."
      : "Use only --billing-plan sandbox --no-claim. Never import a live account.";
  const setup =
    installation === "installed"
      ? `${name} is installed on the team but has no resource connected to this project.`
      : `No ${name} installation was found on this team.`;
  return `${setup} Check for an existing resource for this app first. For approved setup, use vercel integration add ${slug} --scope ${link.orgId} --non-interactive --no-env-pull with explicit environments including Development. ${plan} Never accept terms. Open the browser only if Vercel requires user action. Resume setup to verify.`;
}

async function marketplaceHandoff(
  context: StepContext,
  slug: "neon" | "stripe",
  keys: string[],
) {
  const link = context.link;
  if (!link) throw new SetupError("Verify the project link first.");
  const id = slug === "neon" ? "neon" : "stripe-install";
  const name = slug === "neon" ? "Neon" : "Stripe";
  const project = link.projectName ?? context.projectName;
  const status = await integrationStatus(context.cwd, link, slug);
  const target = {
    check: `development:${keys.join("|")}`,
    project,
    teamId: link.orgId,
  };
  // Missing Development keys do not imply missing consent. Only open or
  // poll the Marketplace when the caller explicitly requests that fallback.
  if (!context.agent?.open && !context.agent?.wait) {
    return handoff(context, id, {
      ...target,
      kind: "agent",
      instructions: context.progress?.data.pending.includes(id)
        ? `Verify the previous ${name} provisioning attempt before retrying. Do not create a duplicate.`
        : await marketplaceInstructions(context.cwd, link, slug, status),
    });
  }
  const action: Handoff = {
    ...target,
    kind: "browser",
    url:
      status === "absent"
        ? `https://vercel.com/marketplace/${slug}`
        : "https://vercel.com/dashboard",
    instructions:
      status === "absent"
        ? `Review any required ${name} approvals on the linked team. Check for an existing resource before connecting ${slug === "stripe" ? "a sandbox" : "a database"} to ${project} with Development enabled.`
        : `Check the ${name} connection for ${project} and enable Development. Verify existing resources before creating another.`,
  };
  if (context.agent?.open && action.url) {
    context.agent.open = false;
    action.browserOpened = await openBrowser(context.cwd, action.url);
    if (!action.browserOpened) return handoff(context, id, action);
  }
  if (context.agent?.wait) {
    info(name, action.instructions);
    // Wait for one decision only. The next provider gets a fresh handoff.
    context.agent.wait = false;
    const deadline = Date.now() + 300_000;
    const progress = spinner(`Waiting for ${name} in Development`);
    try {
      while (Date.now() < deadline) {
        await delay(3000);
        const current = readProjectLink(context.cwd);
        if (
          current?.projectId !== link.projectId ||
          current.orgId !== link.orgId
        )
          throw new SetupError("The project link changed while waiting.");
        const found = await checkedKeys(context, "development");
        if (keys.some((key) => found.includes(key))) {
          const issue = await projectIssue(context.cwd, link, false);
          if (issue) throw new SetupError(issue);
          record(context, id, name, "done");
          return;
        }
      }
    } finally {
      progress.stop(`Finished checking ${name}`, "plain");
    }
    return handoff(context, id, {
      ...target,
      kind: "agent",
      instructions: `Timed out waiting for ${name}. Recheck project resources and team installation before retrying. Do not repeat the browser wait or create a duplicate.`,
    });
  }
  handoff(context, id, action);
}

async function checkedKeys(context: StepContext, environment: string) {
  const { keys, result } = await listEnv(context.cwd, environment);
  if (result.code !== 0)
    throw new SetupError(
      "Cannot verify the " +
        environment +
        " variables. Check Vercel access and retry.",
    );
  return keys;
}

async function hasDevelopmentConnection(
  context: StepContext,
  slug: string,
  label: string,
  keys: string[],
) {
  const variables = await checkedKeys(context, "development");
  if (keys.some((key) => variables.includes(key))) return true;
  // The agent's Marketplace handoff checks existing resources separately.
  if (context.agent) return false;
  const status = await integrationStatus(context.cwd, context.link, slug);
  if (status === "unknown")
    throw new SetupError(
      `Could not verify existing ${label} resources. Check Vercel Marketplace and retry.`,
    );
  if (status === "connected")
    throw new SetupError(
      `${label} is already connected. Enable Development and check its environment variables in Vercel.`,
    );
  return false;
}

async function integrationVisible(context: StepContext, keys: string[]) {
  for (let i = 0; i < 4; i++) {
    if (i) await delay(500 * 2 ** i);
    if (
      (await checkedKeys(context, "development")).some((key) =>
        keys.includes(key),
      )
    )
      return true;
  }
  return false;
}

function beginWrite(context: StepContext, id: string, label: string) {
  const previous = context.progress?.data.steps[id];
  if (previous === "done" || previous === "already")
    context.progress?.start(id);

  if (context.progress?.data.pending.includes(id)) {
    throw new SetupError(
      "A previous " +
        label +
        " attempt was interrupted. Verify the resource before retrying. Run ai-startup doctor for details.",
    );
  }
  context.progress?.start(id);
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
    // The next step pulls Development once, preserving local secrets.
    "--no-env-pull",
    ...scopeArgs(context.link),
  ];
  // A re-run must not open the Marketplace flow for a second database.
  const keys = ["DATABASE_URL", "APP_DATABASE_URL"];
  if (!context.dryRun) {
    const connected = await withProgress(
      "Checking for an existing database",
      hasDevelopmentConnection(context, "neon", "Neon", keys),
      display(context, "neon"),
    );
    if (connected) {
      success("Database already connected");
      record(context, "neon", "Provision Neon", "already");
      return;
    }
    if (context.agent) return marketplaceHandoff(context, "neon", keys);
  }
  const action = await ask(context, {
    id: "neon",
    title: context.preview
      ? "Set up Neon Postgres"
      : "Provision a Neon Postgres database",
    facts: context.preview
      ? [
          ["Database", context.projectName],
          ["Marketplace", "Pick a plan and accept the terms."],
          ["Local access", "Enable Development."],
        ]
      : undefined,
    detail: context.preview
      ? undefined
      : "1. Choose a plan and accept the terms in Vercel Marketplace.\n2. Enable Development so your app can connect locally.",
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
  beginWrite(context, "neon", "Neon provisioning");
  const result = await runVercelInteractive(
    context.cwd,
    argv,
    !context.assumeYes && !context.verbose,
  );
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
  if (
    !(await withProgress(
      "Verifying the Neon connection in Development",
      integrationVisible(context, keys),
      display(context, "neon"),
    ))
  )
    throw new SetupError(
      "Neon installation returned, but Development has no database URL yet. Check the connection and resume setup.",
    );
  integrationResult(
    "Neon",
    context.projectName,
    context.link?.projectName,
    "resource" in result ? result.resource : undefined,
  );
  record(context, "neon", "Provision Neon", "done");
}

async function stepPullEnv(context: StepContext): Promise<void> {
  const action = await ask(context, {
    id: "env-pull",
    title: context.preview
      ? "Sync development settings"
      : "Pull development environment variables",
    facts: context.preview
      ? [
          ["From", "Vercel · Development"],
          ["To", ".env.local"],
          ["Preserve", "Local auth secret"],
        ]
      : undefined,
    detail: context.preview
      ? undefined
      : "Updates .env.local and keeps your local auth secret.",
    command: formatCommand("vercel", [
      "env",
      "pull",
      ".env.local",
      "--environment",
      "development",
      "--yes",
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

  const progress = spinner(
    "Pulling development environment",
    false,
    display(context, "env-pull"),
  );
  const count = await syncDevelopment(context.cwd, context.link);
  if (!count) {
    progress.stop(
      "Could not verify the pull. Kept .env.local unchanged.",
      "failure",
    );
    record(
      context,
      "env-pull",
      "Pull environment variables",
      "failed",
      "Check Vercel Development variables",
    );
    return;
  }
  progress.stop(`Pulled ${count} variables into .env.local`);
  const source = `${count} variables from Vercel Development. This can include other project integrations. Local secrets preserved.`;
  record(context, "env-pull", "Pull environment variables", "done", source);
}

async function stepDbPush(
  context: StepContext,
  packageManager: string,
): Promise<void> {
  const env = readLocalEnv(context.cwd);
  // Older generated apps do not have the token loader for Drizzle Kit.
  const supportsOidc = existsSync(
    join(context.cwd, "scripts/drizzle-neon.mjs"),
  );
  let issue = databaseIssue(env, supportsOidc);
  if (
    !supportsOidc &&
    issue?.includes("OIDC") &&
    !context.assumeYes &&
    !context.dryRun &&
    isInteractive() &&
    !env.APP_DATABASE_URL &&
    !env.APP_DATABASE_URL_UNPOOLED
  ) {
    heading("Connect a password-enabled Neon role");
    if (env.NEON_PROJECT_ID && /^[a-z0-9-]+$/.test(env.NEON_PROJECT_ID))
      log(`https://console.neon.tech/app/projects/${env.NEON_PROJECT_ID}`);
    log(
      "The integration supplied an OIDC-only URL. In Neon, open Roles and add a password-enabled role for this app. In Connect, choose that role and copy the development connection string. It stays in .env.local. Leave blank to stop.",
    );
    const value = await text({
      message: "Development connection string (hidden)",
      secret: true,
      validate: neonConnectionProblem,
    });
    if (value) {
      writeLocalEnv(context.cwd, "APP_DATABASE_URL", value);
      issue = databaseIssue(readLocalEnv(context.cwd), supportsOidc);
    } else {
      record(context, "db-push", "Apply database schema", "stopped");
      return;
    }
  }
  if (issue && !context.dryRun) {
    if (issue === "DATABASE_URL missing") {
      skipped(
        issue,
        "Connect a database and pull the Development environment.",
      );
      record(context, "db-push", "Apply database schema", "skipped", issue);
      return;
    }
    failure(issue);
    record(context, "db-push", "Apply database schema", "failed", issue);
    return;
  }
  const verify = !context.dryRun && hasProbe(context.cwd);
  const rollbackHint = "Refresh the Development connection and retry setup.";
  if (
    !context.dryRun &&
    context.link &&
    context.outcomes.some(
      (step) => step.id === "env-pull" && step.status === "skipped",
    )
  ) {
    if (
      context.assumeYes ||
      !(await confirm({
        message:
          "Use the existing local database settings without refreshing them?",
        initialValue: false,
      }))
    ) {
      record(
        context,
        "db-push",
        "Apply database schema",
        "blocked",
        rollbackHint,
      );
      return;
    }
  }
  const previous = context.progress?.data;
  const version = verify ? schemaVersion(context.cwd) : undefined;
  let initialSchema = false;
  if (verify) {
    const checking = spinner(
      "Checking development database",
      false,
      display(context, "db-push"),
    );
    let result = await probeDatabase(context.cwd, readLocalEnv(context.cwd));
    if (
      result === "auth" &&
      context.outcomes.some(
        (step) => step.id === "env-pull" && step.status === "done",
      )
    ) {
      checking.update("Refreshing Development credentials");
      if (await syncDevelopment(context.cwd, context.link))
        result = await probeDatabase(context.cwd, readLocalEnv(context.cwd));
    }
    initialSchema = result === "empty";
    if (["auth", "error", "unavailable"].includes(result)) {
      checking.stop(probeHint[result], "failure");
      record(
        context,
        "db-push",
        "Apply database schema",
        "failed",
        probeHint[result],
      );
      return;
    }
    if (
      result === "ready" &&
      previous?.schema === version &&
      !previous?.pending.includes("db-push")
    ) {
      checking.stop("Database schema verified");
      record(context, "db-push", "Apply database schema", "already");
      return;
    }
    checking.stop(
      result === "ready"
        ? "Database reachable"
        : initialSchema
          ? "Development database ready for setup"
          : probeHint[result],
      result === "partial" ? "warn" : "success",
    );
    if (result === "partial" && context.assumeYes) {
      record(
        context,
        "db-push",
        "Apply database schema",
        "blocked",
        "Partial schema. Review it in interactive setup.",
      );
      return;
    }
  }
  if (previous?.pending.includes("db-push")) {
    warn(
      "A previous schema change may have been interrupted. Review the database before retrying.",
    );
    if (
      context.assumeYes ||
      !(await confirm({
        message: "Reviewed the database and ready to retry?",
        initialValue: false,
      }))
    ) {
      record(
        context,
        "db-push",
        "Apply database schema",
        "blocked",
        "Review the previous SQL changes",
      );
      return;
    }
  }
  const compact =
    initialSchema && !context.verbose && display(context, "db-push");
  const args =
    packageManager === "pnpm" || (compact && packageManager === "npm")
      ? ["--silent", "run", "db:push"]
      : ["run", "db:push"];
  const checked = readLocalEnv(context.cwd);
  const action = await ask(context, {
    id: "db-push",
    title: context.preview
      ? "Apply the database schema"
      : "Apply the schema to your development database",
    facts: context.preview
      ? [
          ["Environment", "Development"],
          ["Changes", "Tables and indexes"],
          ["Tool", "Drizzle"],
        ]
      : undefined,
    detail: context.preview
      ? "Use a disposable database only."
      : compact
        ? "Create the app tables and indexes. Use a disposable development database only."
        : "Drizzle shows and runs SQL. Use a disposable development database only.",
    aside: env.APP_DATABASE_URL
      ? "Using your APP_DATABASE_URL override. Check that it points to Development."
      : undefined,
    command: formatCommand(packageManager, args),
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
  const settings = databaseEnvironment(checked);
  if (
    JSON.stringify(settings) !==
    JSON.stringify(databaseEnvironment(readLocalEnv(context.cwd)))
  ) {
    record(
      context,
      "db-push",
      "Apply database schema",
      "blocked",
      "Database settings changed during confirmation. Run setup again.",
    );
    return;
  }
  context.progress?.start("db-push");
  const result = compact
    ? await runSchemaPush(context.cwd, packageManager, args, settings)
    : await run(packageManager, args, {
        env: settings,
        cwd: context.cwd,
        interactive: !context.agent,
        timeoutMs: context.agent ? 180000 : undefined,
      });
  if (result.code !== 0) {
    if (supportsOidc && result.code === 78) {
      context.progress?.clear("db-push");
      record(
        context,
        "db-push",
        "Apply database schema",
        "failed",
        "Token failed before SQL ran",
      );
      return;
    }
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
  if (verify) {
    const result = await withProgress(
      "Verifying the database schema",
      probeDatabase(context.cwd, readLocalEnv(context.cwd)),
      display(context, "db-push"),
    );
    if (result !== "ready") {
      record(
        context,
        "db-push",
        "Verify database schema",
        "failed",
        probeHint[result],
      );
      return;
    }
    if (previous) previous.schema = version;
  }
  success(verify ? "Database schema verified" : "Schema applied");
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
    success(`Auto now uses ${[pick.model, ...pick.fallbacks].join(", ")}`);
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
  const models = readAgentModels(context.cwd);
  const freeTier =
    models.length > 0 &&
    models.every((model) => FREE_TIER_PREFERENCE.some((id) => id === model));
  const creditHint = "Add credits in Vercel to use other models.";
  const tierHint = `${models.length === 1 ? "This model is" : "These models are"} on the free tier. ${creditHint}`;
  if (context.preview) {
    context.preview.push({
      id,
      title: freeTier ? "AI Gateway · Free tier models" : title,
      detail: freeTier
        ? creditHint
        : "Check model access without generating tokens.",
      facts: models.length
        ? models.map((model, i) => [i ? "Fallback" : "Primary", model] as const)
        : [["Models", "From the agent configuration"]],
    });
    record(context, id, title, "skipped");
    return;
  }
  const compact = !context.verbose && display(context, id);
  if (attempt === 0 && !compact)
    heading("Check that AI Gateway can serve the assistant's models");
  const credential = gatewayCredential(context.cwd);
  if (attempt === 0 && !compact)
    log(
      `Asks AI Gateway whether this team can use ${models.length > 0 ? models.join(", ") : "the configured models"}. It reads the credential from .env.local, does not print it, and charges nothing.`,
    );
  if (context.dryRun) {
    if (freeTier) log(tierHint);
    record(context, id, title, "skipped");
    return;
  }
  if (models.length === 0) {
    skipped(
      "Skipped: Could not read the automatic model configuration.",
      `Compare it against ${FREE_TIER_MODELS_URL} yourself.`,
    );
    record(context, id, title, "skipped", "model not readable");
    return;
  }
  if (!credential) {
    skipped(
      "Skipped: .env.local has neither AI_GATEWAY_API_KEY nor VERCEL_OIDC_TOKEN.",
      "Link the project and refresh Development credentials before resuming setup.",
    );
    record(context, id, title, "skipped", "no AI Gateway credential");
    return;
  }

  const progress = spinner(
    "Asking AI Gateway which models this team can use",
    false,
    display(context, "gateway-models"),
  );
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

  if (!primary) {
    progress.stop("AI Gateway did not return a model", "warn");
    record(context, id, title, "skipped", "no model returned");
    return;
  }
  if (account !== "unavailable" && primary.status === "unknown") {
    progress.stop(`AI Gateway could not confirm ${primary.id}`, "warn");
    log(
      "Unknown is neither a yes nor a no; it usually clears on its own. Re-run setup to check again.",
    );
    record(context, id, title, "skipped", "could not confirm");
    return;
  }

  if (account === "unavailable" || primary.status !== "eligible") {
    progress.stop("AI Gateway access needs attention", "warn");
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

    record(
      context,
      id,
      title,
      "done",
      `Primary ${primary.id} available. Unavailable fallbacks: ${blockedFallbacks.map(describeVerdict).join(", ")}. Choose available fallbacks or review AI Gateway access.`,
    );
    const outcome = context.outcomes.at(-1);
    if (outcome) {
      outcome.warning = "fallbacks-unavailable";
      if (outcome.detail) log(outcome.detail);
    }
    return;
  }
  progress.stop(
    compact
      ? `AI Gateway · ${primary.id}${fallbacks.length && !unsure.length ? " + fallback" : ""} available`
      : fallbacks.length > 0
        ? `AI Gateway can serve ${primary.id} and its ${fallbacks.length === 1 ? "fallback" : `${fallbacks.length} fallbacks`}`
        : `AI Gateway can serve ${primary.id}`,
  );
  if (unsure.length > 0) {
    log(
      `AI Gateway could not confirm ${unsure.map((verdict) => verdict.id).join(", ")}; re-run setup to check again.`,
      "quiet",
    );
  } else if (freeTier) {
    log(tierHint, "quiet");
  }
  record(context, id, title, "done");
}

export async function stepConnectors(
  context: StepContext,
  state: ProjectState,
): Promise<void> {
  if (state.connections.length === 0) return;

  const compact = !context.verbose && display(context, "connect:");
  if (!compact) {
    heading("Connectors");
    log(
      "Each service is created on your team and attached to this project together. The integrations page shows it as not configured until both are done.",
    );
  }

  let existing: Connector[] = [];
  if (!context.dryRun) {
    const progress = spinner(
      compact
        ? "Checking connections"
        : "Checking existing Vercel connectors across all team projects",
      Boolean(compact),
      display(context, "connect:"),
    );
    const listing = await listConnectors(context.cwd, context.link);
    if (!listing.connectors) {
      progress.stop("Could not check existing connectors", "failure");
      // Without the team's real list every connector looks missing, and
      // creating them all again fails with a 409 or makes duplicates.
      failure(
        "Could not list this team's connectors, so none were created.",
        "Re-run setup once `vercel connect list --all-projects` works.",
      );
      const output = `${listing.result.stdout}\n${listing.result.stderr}`;
      if (!context.agent) log(output.trim().split("\n").slice(-4).join("\n"));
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
    progress.stop("Checked existing Vercel connectors");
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
    const uid: string | null = found?.uid ?? null;
    if (found) {
      if (context.link && found.projectIds.includes(context.link.projectId)) {
        success(
          compact
            ? `${connection.name} already connected`
            : `${connection.name}: connector ${expected} is attached`,
        );
        record(
          context,
          `connect:${id}`,
          `Connector for ${connection.name}`,
          "already",
        );
        record(
          context,
          `attach:${id}`,
          `Attach ${connection.name} connector`,
          "already",
        );
        continue;
      }
      // Created on an earlier run, or by hand, and never attached: the
      // connector exists in the team but this project cannot use it yet.
      if (!compact)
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
  const compact =
    !context.verbose && display(context, `attach:${connection.id}`);
  if (!confirmed) {
    const action = await ask(context, {
      id: `attach:${connection.id}`,
      title: `Connect ${connection.name}`,
      detail: compact
        ? "Use the existing team connector for this project."
        : `Attaches ${uid} to this project so the integrations page can offer ${connection.name}. The connector already exists.`,
      facts: [
        ["Connector", uid],
        ["Project", link.projectName ?? context.projectName],
      ],
      collapseCommands: true,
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
  const progress = spinner(
    `Attaching ${uid}`,
    false,
    display(context, `attach:${connection.id}`),
  );
  const result = await run("vercel", argv, {
    cwd: context.cwd,
    timeoutMs: 60_000,
  });
  if (result.code !== 0) {
    progress.stop(`Could not attach ${uid}`, "failure");
    if (!context.agent)
      log(result.stderr.trim().split("\n").slice(-4).join("\n"));
    record(
      context,
      `attach:${connection.id}`,
      `Attach ${connection.name} connector`,
      "failed",
    );
    return;
  }
  progress.stop(
    compact
      ? `${connection.name} connected · ${compact.review.name}`
      : `${connection.name} connector attached`,
  );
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
  const { connectors } = await withProgress(
    `Verifying the ${service} connector`,
    listConnectors(context.cwd, context.link),
  );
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
  const compact =
    !context.verbose && display(context, `connect:${connection.id}`);
  if (!context.preview && (!compact || byo)) {
    heading(`Connect ${connection.name}`);
    log(connection.description);
    if (byo) log(byo);
    if (connection.notes) log(connection.notes, "quiet");
  }

  // Non-interactive runs have nobody to ask for a client secret, and a
  // connector created without one is worse than no connector.
  if (!context.dryRun && connection.byoOAuth && context.agent) {
    dataFile = context.agent.oauthFile;
    if (!dataFile) {
      handoff(context, `connect:${connection.id}`, {
        kind: "browser",
        url: connection.oauthDocsUrl,
        instructions: `Register a ${connection.name} OAuth client with redirect ${CONNECT_REDIRECT_URI}. Save the clientId/clientSecret JSON outside the project and share only the file location.`,
      });
      return null;
    }
  }
  if (
    !context.dryRun &&
    context.assumeYes &&
    connection.byoOAuth &&
    !dataFile
  ) {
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

  if (!context.dryRun && connection.byoOAuth && !dataFile) {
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
      placeholder: `../${connection.id}-oauth.json`,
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
          ? `../${connection.id}-oauth.json`
          : undefined),
    }),
    ...scopeArgs(context.link),
  ];
  const attachCommand = context.link
    ? formatCommand("vercel", attachArgv(uid, context.link))
    : formatCommand("vercel", ["connect", "attach", uid, "--yes"]);

  const action = await ask(context, {
    id: `connect:${connection.id}`,
    title: `Connect ${connection.name}`,
    browser: true,
    aside:
      context.preview && byo ? "Requires your own OAuth client." : undefined,
    extra: context.preview ? byo : undefined,
    detail: compact
      ? "Create and attach a team connector."
      : `Creates a ${connection.name} connector named ${uid}. Attaches ${uid} to this project so the integrations page can offer ${connection.name}.`,
    facts: [
      ["Connector", uid],
      ["Project", context.link?.projectName ?? context.projectName],
      ["Access", connection.description],
    ],
    command: [formatCommand("vercel", argv), attachCommand],
    canSkip: true,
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
    if (context.dryRun)
      record(
        context,
        `attach:${connection.id}`,
        `Attach ${connection.name} connector`,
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
  const create = () =>
    run("vercel", argv, {
      cwd: context.cwd,
      interactive: !context.agent,
      timeoutMs: context.agent ? 300000 : undefined,
      capture: true,
      // Leave browser URLs and all prompts intact. The result appears once,
      // after attachment, and the captured UID is still checked below.
      filterOutput: compact
        ? (text) =>
            text
              .split(/(?<=\n)/)
              .filter(
                (line) =>
                  !/^>?\s*Created connector [\w.-]+\/[\w.-]+$/.test(
                    stripVTControlCharacters(line).trim(),
                  ),
              )
              .join("")
        : undefined,
    });
  let result = await create();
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
    if (!compact) printCommand(formatCommand("vercel", argv));
    result = await create();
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
  if (!compact) success(`${connection.name} connector created`);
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
    "Create a test sandbox or import a live Stripe account. Accept the terms in Vercel Marketplace.\nVercel stores the secret key for the next environment sync.",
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
    const connected = await withProgress(
      `Checking for an existing ${install.name} connection`,
      hasDevelopmentConnection(context, install.slug, install.name, [
        install.key,
      ]),
      display(context, install.id),
    );
    if (connected) {
      success(`${install.name}: ${install.key} is already on this project`);
      record(context, install.id, title, "already");
      return;
    }
    if (context.agent)
      return marketplaceHandoff(context, "stripe", [install.key]);
  }
  const action = await ask(context, {
    id: install.id,
    title: context.preview ? title : install.title,
    detail: context.preview ? undefined : install.detail,
    facts: context.preview
      ? [
          ["Account", "Create a sandbox or import a live account."],
          ["Marketplace", "Review and accept the terms."],
          ["Secret", "Stored on Vercel for the next sync."],
        ]
      : undefined,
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
  beginWrite(context, install.id, install.name);
  const result = await runVercelInteractive(
    context.cwd,
    argv,
    !context.assumeYes && !context.verbose,
  );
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
  if (
    !(await withProgress(
      `Verifying the ${install.name} connection in Development`,
      integrationVisible(context, [install.key]),
      display(context, install.id),
    ))
  )
    throw new SetupError(
      "Check the " +
        install.name +
        " connection for Development before resuming.",
    );
  integrationResult(
    install.name,
    context.projectName,
    context.link?.projectName,
    "resource" in result ? result.resource : undefined,
  );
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
  if (context.agent) {
    handoff(context, stepId, {
      kind: "agent",
      instructions: "Make the Stripe CLI available on PATH before resuming.",
    });
    return false;
  }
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
      "Connect Stripe and refresh Development credentials before resuming setup.",
    );
  }
  record(context, stepId, stepTitle, "skipped", "STRIPE_SECRET_KEY missing");
  return null;
}

function stripeFailed(result: RunResult, what: string) {
  failure(`\`stripe ${what}\` exited non-zero.`);
  if (result.cancelled) warn("Stripe request cancelled.");
}

async function previewStripe(
  context: StepContext,
  step: SetupAction & { id: string; canSkip: boolean },
) {
  if ((await ask(context, step)) === "quit") {
    record(context, step.id, step.title, "stopped");
    return;
  }
  for (const item of context.plan ?? []) {
    if (item.id.startsWith(`${step.id}:`))
      record(context, item.id, item.title, "skipped");
  }
}

async function stepStripeCatalog(
  context: StepContext,
  packageManager: string,
): Promise<void> {
  const id = "stripe-catalog";
  const title = "Create Stripe products and prices";
  const interactive = display(context, id);
  const compact = !context.verbose && interactive;
  const tiers = planIds.map((key) => ({
    name: plans[key].name,
    price: `${formatPrice(plans[key])}/mo`,
    allowance: `${formatTokens(plans[key].monthlyTokens)} tokens`,
  }));
  const priceWidth = Math.max(...tiers.map((tier) => tier.price.length));
  const step = {
    id,
    title,
    canSkip: true,
    detail: !compact
      ? [
          "The Free plan is built into the app.",
          ...(interactive
            ? []
            : tiers.map(
                ({ name, price, allowance }) =>
                  `${name}  ${price} · ${allowance}`,
              )),
          ...paidTiers.map(
            (tier) =>
              `Looks for an active price tagged ${tier.lookupKey}. If missing, creates the ${tier.name} product and the $${(tier.unitAmount / 100).toFixed(2)} monthly price.`,
          ),
        ].join("\n")
      : "Free is built in. Create missing paid plans.",
    facts: tiers.map(
      ({ name, price, allowance }) =>
        [name, `${price.padEnd(priceWidth)} · ${allowance}`] as const,
    ),
    collapseCommands: true,
    command: paidTiers.flatMap((tier) => [
      formatCommand("stripe", priceLookupArgv(tier)),
      formatCommand("stripe", productCreateArgv(tier)),
      formatCommand("stripe", priceCreateArgv(tier, "<product-id>")),
    ]),
  };
  if (context.dryRun) return previewStripe(context, step);
  const key = stripeKey(context, id, title);
  if (!key) return;
  if (
    keyMode(key) === "live" &&
    context.agent &&
    !context.agent.allowLiveStripe
  ) {
    handoff(context, id, {
      kind: "approval",
      instructions:
        "Live Stripe account detected. Confirm creating real products, prices and webhooks before continuing.",
    });
    return;
  }
  const action = await ask(context, {
    ...step,
    aside:
      keyMode(key) === "live"
        ? "Live Stripe account. Customers can buy these plans immediately."
        : undefined,
  });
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
    const progress = spinner(
      `${tier.name}: checking for ${tier.lookupKey}`,
      false,
      display(context, id),
    );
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
    const data = parseStripeJson(lookup.stdout)?.data;
    if (
      !Array.isArray(data) ||
      (data.length && !firstListedId(lookup.stdout))
    ) {
      progress.stop("Could not read the Stripe price list", "failure");
      throw new SetupError("Could not verify existing Stripe prices.");
    }
    const existing = firstListedId(lookup.stdout);
    if (existing) {
      progress.stop(
        compact
          ? `${tier.name} monthly price already exists`
          : `${tier.name}: price ${existing} already carries ${tier.lookupKey}`,
      );
      record(context, `${id}:${tier.id}`, `${tier.name} price`, "already");
      continue;
    }
    progress.update(`${tier.name}: creating product`);
    beginWrite(context, `${id}:${tier.id}`, `${tier.name} price`);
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
        `Product ${productId} exists without a price. Check the product in Stripe before trying again.`,
      );
      record(context, `${id}:${tier.id}`, `${tier.name} price`, "failed");
      return;
    }
    progress.stop(
      compact
        ? `${tier.name} monthly price created`
        : `${tier.name}: ${priceId} created with lookup key ${tier.lookupKey}`,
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
  const title = "Set up Stripe webhooks";
  const compact = !context.verbose && display(context, id);
  const step = {
    id,
    title,
    canSkip: true,
    collapseCommands: true,
    facts: [
      ["Local", ".env.local"] as const,
      ...(deploys
        ? [["Hosted", "Vercel · Preview and Production"] as const]
        : []),
      ["Endpoint", WEBHOOK_PATH] as const,
    ],
    detail: compact
      ? deploys
        ? "Register the production endpoint and save both signing secrets."
        : "Save the signing secret for local subscription events."
      : `Prints the signing secret for storage in .env.local without displaying it. Run ${formatCommand("stripe", listenForwardArgv())} alongside the dev server.` +
        (deploys
          ? "\nRegister the production endpoint and store its secret on Vercel for Preview and Production."
          : ""),
    extra: `For local testing, run ${formatCommand("stripe", listenForwardArgv())} alongside your dev server.`,
    command: [
      formatCommand("stripe", listenSecretArgv),
      ...(deploys
        ? [
            formatCommand(
              "stripe",
              webhookEndpointArgv(`https://<production-domain>${WEBHOOK_PATH}`),
            ),
            ...["preview", "production"].map((target) =>
              formatCommand(
                "vercel",
                envAddArgv("STRIPE_WEBHOOK_SECRET", target, true, context.link),
              ),
            ),
          ]
        : []),
    ],
  };
  if (context.dryRun) return previewStripe(context, step);
  const key = stripeKey(context, id, title);
  if (!key) return;
  if (
    context.agent &&
    keyMode(key) === "live" &&
    !context.agent.allowLiveStripe
  ) {
    handoff(context, id, {
      kind: "approval",
      instructions:
        "Confirm changes to live Stripe webhooks before continuing.",
    });
    return;
  }
  const action = await ask(context, {
    ...step,
    aside:
      keyMode(key) === "live"
        ? "Live Stripe account. This setup uses real subscription events."
        : undefined,
  });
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
    success(
      compact
        ? "Local signing secret already saved"
        : "Local webhook secret is already in .env.local",
    );
    record(context, `${id}:local`, "Local webhook secret", "already");
  } else {
    const progress = spinner(
      "Reading the `stripe listen` signing secret",
      false,
      display(context, "stripe-webhook"),
    );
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
    progress.stop(
      compact
        ? "Local signing secret saved in .env.local"
        : "STRIPE_WEBHOOK_SECRET written to .env.local (not printed)",
    );
    record(context, `${id}:local`, "Local webhook secret", "done");
  }

  if (!deploys || !context.link) return;

  const keys = await withProgress(
    "Checking Stripe webhook settings",
    checkedKeys(context, "production"),
  );
  if (keys.includes("STRIPE_WEBHOOK_SECRET")) {
    success(
      compact
        ? "Production signing secret already saved"
        : "Stripe: STRIPE_WEBHOOK_SECRET is already set for Production",
    );
    record(context, `${id}:hosted`, "Hosted webhook endpoint", "already");
    return;
  }
  // Project names are not globally unique. Only send events to a verified
  // production domain returned for this project, even in unattended setup.
  const domain = await withProgress(
    "Looking up the production domain",
    productionDomain(context.cwd, context.link),
  );
  if (!domain) {
    record(context, `${id}:hosted`, "Hosted webhook endpoint", "failed");
    throw new SetupError(
      "Could not verify the linked project's production domain. Check Vercel project access and Domains, then rerun setup. No Stripe endpoint was created.",
    );
  }
  if (!compact) log(`Production domain of the linked project: ${domain}`);
  const url = `https://${domain}${WEBHOOK_PATH}`;
  const argv = webhookEndpointArgv(url);
  if (!compact) {
    log(`Registers the hosted endpoint at ${url}.`);
    printCommand(formatCommand("stripe", argv));
  }
  const progress = spinner(
    "Registering the hosted webhook endpoint",
    false,
    display(context, "stripe-webhook"),
  );
  beginWrite(context, `${id}:hosted`, "Stripe webhook");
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
    compact
      ? `Stripe webhook connected · ${url}`
      : `Webhook endpoint registered for ${url}. Secret stored for Preview and Production.`,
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
    const present = await withProgress(
      "Checking Preview and Production secrets",
      Promise.all(
        environments.map(async (environment) =>
          (await checkedKeys(context, environment)).includes(
            "BETTER_AUTH_SECRET",
          ),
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
  const compact = !context.verbose && display(context, "env-upload");
  const targets = environments
    .map((env) => (env === "preview" ? "Preview" : "Production"))
    .join(" and ");
  const action = await ask(context, {
    id: "env-upload",
    title: "Store deployment secrets on Vercel",
    detail: compact
      ? "Generate a separate secret for each missing environment."
      : "Generate a fresh BETTER_AUTH_SECRET for each missing environment. Your local secret stays private. BETTER_AUTH_URL defaults to the platform hostname.",
    facts: [
      ["Project", context.link?.projectName ?? context.projectName],
      ["Variable", "BETTER_AUTH_SECRET"],
      ["Save to", targets],
    ],
    command: environments.map((environment) =>
      formatCommand(
        "vercel",
        envAddArgv("BETTER_AUTH_SECRET", environment, true, context.link),
      ),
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
    const progress = spinner(
      `Saving the ${environment} secret`,
      Boolean(compact),
    );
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
  if (compact) success(`Auth secret saved · ${targets}`);
  record(context, "env-upload", "Store deployment secrets", "done");
}

async function reportHostedAssistant(context: StepContext, host: string) {
  if (!context.link || !context.plan?.some(({ id }) => id === "gateway-models"))
    return;
  const readiness = await hostedReadiness(context.cwd, context.link, host);
  const outcome = context.outcomes.at(-1);
  if (outcome) outcome.readiness = readiness;
  const detail = hostedReadinessDetail(readiness);
  if (readiness.status === "ready") success("Deployed assistant ready", detail);
  else warn("Deployment exists; assistant is not verified ready", detail);
}

async function stepDeploy(context: StepContext): Promise<void> {
  const panel = display(context, "deploy");
  const previous = context.progress?.data.deployment;
  if (previous && context.link) {
    const target = await withProgress(
      "Verifying the previous deployment",
      deploymentTarget(context.cwd, context.link, previous),
    );
    if (target) {
      if (!panel) success(`Deployment verified · https://${previous}`);
      record(
        context,
        "deploy",
        "Deploy to Vercel",
        "already",
        `https://${previous}`,
      );
      const outcome = context.outcomes.at(-1);
      if (outcome) outcome.target = target;
      await reportHostedAssistant(context, previous);
      return;
    }
    context.progress?.start("deploy");
    throw new SetupError(
      "Cannot verify the previous deployment. Check it in Vercel before redeploying.",
    );
  }
  // Vercel can promote a first deployment directly to Production.
  if (!context.dryRun) {
    const env = readLocalEnv(context.cwd);
    for (const environment of ["preview", "production"]) {
      const { keys, result } = await withProgress(
        `Checking the ${environment} database settings`,
        listEnv(context.cwd, environment),
      );
      const issue =
        result.code === 0
          ? deploymentDatabaseIssue(env, keys, environment)
          : `Could not verify database configuration in Vercel ${environment}.`;
      if (
        issue &&
        result.code === 0 &&
        env.APP_DATABASE_URL &&
        !context.assumeYes &&
        isInteractive()
      ) {
        log(
          `Vercel ${environment} needs APP_DATABASE_URL. Paste the connection string for its migrated branch to save it as a sensitive variable. Leave blank to stop.`,
        );
        const value = await text({
          message: `${environment} connection string (hidden)`,
          secret: true,
          validate: neonConnectionProblem,
        });
        if (
          value &&
          (
            await addEnv(
              context.cwd,
              context.link,
              "APP_DATABASE_URL",
              value,
              environment,
              true,
            )
          ).code === 0
        )
          continue;
      }
      if (issue) {
        failure(issue);
        record(context, "deploy", "Deploy to Vercel", "failed", issue);
        return;
      }
    }
  }
  const action = await ask(context, {
    id: "deploy",
    title: "Deploy to Vercel",
    deployProject: context.preview ? undefined : panel?.review.name,
    facts: context.preview
      ? [["Project", panel?.review.name ?? context.projectName]]
      : undefined,
    collapseCommands: true,
    detail:
      "The first deploy may go to Production.\nLater deploys create previews.",
    command: formatCommand("vercel", ["deploy", ...scopeArgs(context.link)]),
    canSkip: true,
  });
  if (action === "quit") {
    record(context, "deploy", "Deploy to Vercel", "stopped");
    return;
  }
  if (action === "skip" || context.dryRun) {
    record(context, "deploy", "Deploy to Vercel", "skipped");
    return;
  }

  const inventory = spinner("Checking files before upload", Boolean(panel));
  const dry = await run(
    "vercel",
    ["deploy", "--dry", "--json", ...scopeArgs(context.link)],
    {
      cwd: context.cwd,
      timeoutMs: 180_000,
    },
  );
  if (dry.code !== 0) {
    inventory.stop("Could not compute the upload inventory", "failure");
    record(
      context,
      "deploy",
      "Deploy to Vercel",
      "blocked",
      "Upload inventory unavailable",
    );
    return;
  } else {
    const leaked = uploadedEnvFiles(dry.stdout);
    if (leaked === null) {
      inventory.stop("Could not read the upload inventory", "failure");
      record(
        context,
        "deploy",
        "Deploy to Vercel",
        "blocked",
        "Unrecognized upload inventory",
      );
      return;
    } else if (leaked.length > 0) {
      inventory.stop("Refusing to deploy", "failure");
      failure(
        `The upload inventory includes ${leaked.join(", ")}.`,
        "Fix .vercelignore before deploying; nothing was uploaded.",
      );
      record(
        context,
        "deploy",
        "Deploy to Vercel",
        "failed",
        "env file in inventory",
      );
      return;
    } else {
      inventory.stop("Upload inventory has no local environment files");
    }
  }

  beginWrite(context, "deploy", "deployment");
  const progress = spinner(
    panel ? "In progress" : "Deploying to Vercel",
    Boolean(panel),
    panel,
  );
  const result = await run("vercel", ["deploy", ...scopeArgs(context.link)], {
    cwd: context.cwd,
    timeoutMs: 20 * 60_000,
  });
  if (result.code !== 0) {
    progress.stop("Deployment failed", "failure");
    log("Check the deployment in Vercel before retrying.");
    record(
      context,
      "deploy",
      "Deploy to Vercel",
      "failed",
      "Check Vercel, then run doctor --fix if no deployment was created",
    );
    return;
  }
  const url = deploymentUrl(result.stdout);
  if (!url) {
    progress.stop("Check the deployment in Vercel", "warn");
    record(
      context,
      "deploy",
      "Deploy to Vercel",
      "failed",
      "No deployment URL returned",
    );
    return;
  }
  if (panel) progress.update("Verifying deployment");
  const host = new URL(url).hostname;
  if (context.progress) context.progress.data.deployment = host;
  const target =
    context.link && (await deploymentTarget(context.cwd, context.link, host));
  if (!target) {
    progress.stop("Deployment submitted. Check its status in Vercel.", "warn");
    record(
      context,
      "deploy",
      "Verify deployment",
      "blocked",
      "Waiting for Vercel to confirm readiness",
    );
    return;
  }
  progress.stop(`Deployed · ${target} · ${url}`);
  record(context, "deploy", "Deploy to Vercel", "done", url);
  const outcome = context.outcomes.at(-1);
  if (outcome) outcome.target = target;
  await reportHostedAssistant(context, host);
}

/* -------------------------------------------------------------------------- */

function planFor(state: ProjectState) {
  return setupPlan(
    featureCatalog.filter((feature) => state.features.includes(feature.id)),
    state.connections,
    connectionCatalog,
  );
}

export async function runWalkthrough(
  options: WalkthroughOptions,
): Promise<StepOutcome[]> {
  const plan = planFor(options.state);
  const preview = options.dryRun && !options.assumeYes && isInteractive();
  const name =
    (preview && readProjectLink(options.state.root)?.projectName) ||
    options.state.projectName;
  let release: (() => void) | undefined;
  try {
    if (
      !options.reviewed &&
      !options.assumeYes &&
      isInteractive() &&
      !(await reviewSetup({ name, steps: plan }, options.dryRun))
    ) {
      return [{ id: "setup", title: "Set up Vercel", status: "stopped" }];
    }
    if (options.dryRun) {
      if (!preview) return walk(options, plan);
      // Collect the existing dry-run actions once. Browsing back and forth
      // renders only these descriptions and never re-enters the walkthrough.
      const steps: PreviewStep[] = [];
      const outcomes = await walk(options, plan, undefined, steps);
      if (!setupIncomplete(outcomes))
        await previewSetup(name, steps, options.verbose);
      return outcomes;
    }
    release = lockSetup(options.state.root);
    const progress = new Progress(options.state.root);
    if (Object.keys(progress.data.steps).length && isInteractive())
      info("Resuming setup. Checking completed steps.");
    return await walk(options, plan, progress);
  } catch (error) {
    if (error instanceof PromptCancelledError && !options.dryRun)
      setupStep({
        title: "Resume setup",
        command: resumeCommand(options.state.root),
      });
    if (!(error instanceof SetupError)) throw error;
    failure(error.message);
    return [
      { id: "setup", title: "Setup", status: "failed", detail: error.message },
    ];
  } finally {
    release?.();
  }
}

async function walk(
  options: WalkthroughOptions,
  plan: PlannedSetupStep[],
  progress?: Progress,
  preview?: PreviewStep[],
) {
  const context: StepContext = {
    preview,
    progress,
    agent: options.agent && { ...options.agent },
    cwd: options.state.root,
    assumeYes: options.assumeYes,
    verbose: preview ? false : options.verbose,
    dryRun: options.dryRun,
    outcomes: [],
    plan,
    projectName: options.state.projectName,
    stopped: false,
    link: null,
  };

  if (context.agent && context.dryRun) {
    return (context.plan ?? []).map(({ id, title }) => ({
      id,
      title,
      status: "skipped" as const,
      detail: "dry run",
    }));
  }
  if (options.dryRun && !preview) {
    info("Dry run", "Preview only. No setup commands will run.");
  }

  try {
    const ready = await stepPreflight(context, options.state.packageManager);
    if (context.stopped || (!ready && !options.dryRun)) return context.outcomes;

    const billing =
      context.plan?.some((step) => step.id === "stripe-install") ?? false;
    const deploys = context.plan?.some((step) => step.id === "deploy") ?? false;

    const linked = await stepLink(context);
    if (context.stopped || setupIncomplete(context.outcomes))
      return context.outcomes;
    if (
      linked &&
      context.link &&
      options.github &&
      !options.assumeYes &&
      !options.dryRun
    ) {
      const outcome = context.outcomes.find(
        (step) => step.id === "vercel-link",
      );
      if (outcome)
        outcome.deployOnPush = await connectGitHubDeployments(
          context.cwd,
          context.link,
          options.github,
          Boolean(context.canOfferGit),
        );
    }
    const manager = options.state.packageManager;
    if (
      !context.dryRun &&
      (linked || readLocalEnv(context.cwd).DATABASE_URL) &&
      !dependenciesInstalled(context.cwd)
    ) {
      const action = options.skipInstall
        ? "skip"
        : await ask(context, {
            id: "dependencies",
            title: "Install missing dependencies",
            command: formatCommand(manager, ["install"]),
            canSkip: false,
          });
      if (action !== "run") {
        record(
          context,
          "dependencies",
          "Install dependencies",
          action === "quit" ? "stopped" : "blocked",
          "Dependencies are required for setup",
        );
        return context.outcomes;
      }
      const result = await withProgress(
        "Installing project dependencies",
        run(manager, ["install"], {
          cwd: context.cwd,
          timeoutMs: 900000,
        }),
      );
      if (result.code !== 0 || !dependenciesInstalled(context.cwd)) {
        record(
          context,
          "dependencies",
          "Install dependencies",
          "failed",
          `Retry ${manager} install in the app`,
        );
        return context.outcomes;
      }
      record(context, "dependencies", "Install dependencies", "done");
    }

    if (linked || options.dryRun) {
      await stepNeon(context);
      if (
        context.stopped ||
        setupIncomplete(context.outcomes) ||
        context.progress?.data.pending.includes("neon")
      )
        return context.outcomes;
      if (billing) {
        await stepMarketplaceInstall(context, STRIPE_INSTALL);
        if (
          context.stopped ||
          setupIncomplete(context.outcomes) ||
          context.progress?.data.pending.includes(STRIPE_INSTALL.id)
        )
          return context.outcomes;
      }
      await stepPullEnv(context);
      if (context.stopped) return context.outcomes;
      if (setupIncomplete(context.outcomes)) {
        record(
          context,
          "db-push",
          "Apply database schema",
          "blocked",
          "Environment unavailable",
        );
        if (deploys)
          record(
            context,
            "deploy",
            "Deploy to Vercel",
            "blocked",
            "Schema incomplete",
          );
        return context.outcomes;
      }
    } else {
      warn(
        "Skipping the Vercel steps.",
        "Without a linked project the database, connectors, and deployment steps have nowhere to go.",
      );
    }

    if (
      !linked &&
      !context.dryRun &&
      databaseIssue(readLocalEnv(context.cwd)) !== "DATABASE_URL missing"
    ) {
      record(
        context,
        "db-push",
        "Apply database schema",
        "blocked",
        "Verify the Vercel project first",
      );
      return context.outcomes;
    }
    await stepDbPush(context, options.state.packageManager);
    if (!context.dryRun && !linked && context.assumeYes) {
      record(
        context,
        "setup",
        "Verify Vercel access",
        "blocked",
        "Check vercel whoami and sign in",
      );
      return context.outcomes;
    }
    if (context.stopped) return context.outcomes;
    const schema = context.outcomes.find((step) => step.id === "db-push");
    if (
      !context.dryRun &&
      schema?.status !== "done" &&
      schema?.status !== "already"
    ) {
      if (deploys && linked) {
        record(
          context,
          "deploy",
          "Deploy to Vercel",
          "blocked",
          "Schema incomplete",
        );
        return context.outcomes;
      }
      return context.outcomes;
    }
    if (context.plan?.some((step) => step.id === "gateway-models")) {
      await stepGatewayModels(context);
      if (
        context.stopped ||
        (context.agent && setupIncomplete(context.outcomes))
      )
        return context.outcomes;
    }

    // The hosted webhook depends on both billing and deployment.
    if (billing) {
      await stepStripeCatalog(context, options.state.packageManager);
      if (
        context.stopped ||
        context.outcomes.some(
          (step) =>
            step.id.startsWith("stripe") &&
            (step.status === "failed" || step.status === "blocked"),
        )
      )
        return context.outcomes;
      await stepStripeWebhook(
        context,
        options.state.packageManager,
        deploys && (linked || options.dryRun),
      );
      if (
        context.stopped ||
        (context.agent && setupIncomplete(context.outcomes))
      )
        return context.outcomes;
    }

    if (linked || options.dryRun) {
      await stepConnectors(context, options.state);
      if (context.stopped) return context.outcomes;
      if (deploys) {
        if (setupIncomplete(context.outcomes)) {
          record(
            context,
            "deploy",
            "Deploy to Vercel",
            "blocked",
            "Resolve earlier failures first",
          );
          return context.outcomes;
        }
        if (!context.dryRun && context.link) {
          const issue = await withProgress(
            "Verifying the Vercel project before deployment",
            projectIssue(context.cwd, context.link),
          );
          if (issue) {
            record(context, "deploy", "Deploy to Vercel", "blocked", issue);
            return context.outcomes;
          }
        }
        if (
          context.agent &&
          !context.dryRun &&
          !context.agent.allowDeploy &&
          !context.progress?.data.deployment
        ) {
          handoff(context, "deploy", {
            kind: "approval",
            instructions:
              "Confirm deployment to Vercel. A first deployment may go to Production.",
          });
          return context.outcomes;
        }
        await stepUploadEnv(context);
        if (context.stopped) return context.outcomes;
        if (
          !context.dryRun &&
          !["done", "already"].includes(context.outcomes.at(-1)?.status ?? "")
        ) {
          record(
            context,
            "deploy",
            "Deploy to Vercel",
            "blocked",
            "Deployment secrets unverified",
          );
          return context.outcomes;
        }
        await stepDeploy(context);
      }
    }
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    failure(error.message);
    record(context, "verification", "Verify setup", "failed", error.message);
  }
  return context.outcomes;
}

export function setupIncomplete(outcomes: StepOutcome[]) {
  return outcomes.some(
    ({ status }) => status === "failed" || status === "blocked",
  );
}

export function resumeCommand(root: string) {
  const directory = relative(process.cwd(), root);
  const target = directory.startsWith("..")
    ? root
    : directory && !directory.startsWith(".")
      ? `./${directory}`
      : directory;
  return cliCommand(["setup", ...(target ? [target] : [])]);
}

export function printOutcomes(
  outcomes: StepOutcome[],
  state: ProjectState,
  dryRun = false,
) {
  const root = state.root;
  if (outcomes.length === 0) return;
  const symbols: Record<StepStatus, string> = {
    done: "done",
    already: "already set up",
    skipped: "skipped",
    failed: "FAILED",
    blocked: "blocked",
    stopped: "stopped here",
    waiting: "waiting for action",
  };
  if (isInteractive()) {
    const pending = outcomes.filter(
      ({ status }) => status !== "done" && status !== "already",
    );
    if (dryRun && !setupIncomplete(outcomes)) return;
    if (
      outcomes.length === 1 &&
      outcomes[0]?.id === "setup" &&
      outcomes[0].status === "stopped"
    ) {
      if (!dryRun)
        setupStep({ title: "Resume setup", command: resumeCommand(root) });
      return;
    }
    const project = readProjectLink(root)?.projectName ?? state.projectName;
    if (!dryRun)
      setupSummary({
        review: {
          name: project,
          steps: planFor(state),
        },
        outcomes,
      });
    for (const step of pending) {
      const reason = step.detail ? `  ·  ${step.detail}` : "";
      bullet(`${symbols[step.status].padEnd(7)}  ${step.title}${reason}`);
    }

    for (const step of outcomes) {
      if (step.warning) warn(step.title, step.detail);
      if (step.id === "deploy" && step.target && step.detail)
        deploymentResult(project, step.target, step.detail);
    }
    if (pending.length && !pending.some((s) => s.status === "waiting"))
      setupStep({ title: "Resume setup", command: resumeCommand(root) });
    return;
  }
  table(
    "Setup summary",
    outcomes.map((outcome) => [
      outcome.title,
      symbols[outcome.status] + (outcome.detail ? ` (${outcome.detail})` : ""),
    ]),
  );
  if (
    !outcomes.some((s) => s.status === "waiting") &&
    outcomes.some(({ status }) => status !== "done" && status !== "already")
  ) {
    setupStep({
      title: dryRun ? "Apply these steps" : "Resume setup",
      command: resumeCommand(root),
    });
  }
}
