// The `create` flow: ask, resolve, plan, show the plan, write, install, and
// hand off to the setup walkthrough. Generation is offline and reversible up
// to the moment the first file is written. Publishing requires separate approval.

import { tmpdir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import { ResolveError } from "@ai-startup/feature-kit";
import {
  ArgError,
  flagBool,
  flagList,
  flagString,
  type ParsedArgs,
} from "../args.ts";
import {
  connectionIds,
  connections,
  defaultConnectionIds,
} from "../catalog/connections.ts";
import {
  installEve,
  pendingSlack,
  prepareEve,
  resumeEve,
  validateEve,
} from "../catalog/eve.ts";
import { featureById, optionalFeatureIds } from "../catalog/features.ts";
import { readAnchorBodies, readBaseManifest } from "../engine/base.ts";
import { loadCatalog } from "../engine/catalog.ts";
import {
  assertDestinationUsable,
  type ExecuteResult,
  execute,
  plannedFileCount,
} from "../engine/execute.ts";
import {
  PACKAGE_MANAGERS,
  type PackageManager,
  type Plan,
  plan,
} from "../engine/plan.ts";
import { resolve as resolveFeatures } from "../engine/resolve.ts";
import { publishToGitHub } from "../setup/github.ts";
import { repositoryRoot } from "../setup/link.ts";
import { cliCommand, formatCommand, run, which } from "../setup/process.ts";
import {
  printOutcomes,
  readProjectState,
  resumeCommand,
  runWalkthrough,
  setupIncomplete,
} from "../setup/walkthrough.ts";
import { bold } from "../tui/ansi.ts";
import { pickIntegrations } from "../tui/integrations.ts";
import type { CreateStage, Row } from "../tui/layout.ts";
import {
  failure,
  info,
  intro,
  line,
  log,
  narrateToStderr,
  outro,
  preview,
  ready,
  spinner,
  success,
  table,
  warn,
} from "../tui/output.ts";
import {
  confirm,
  isInteractive,
  reviewSetup,
  select,
  setPromptStreams,
  text,
} from "../tui/prompt.ts";
import { VERSION } from "../version.ts";
import { setupCommand } from "./setup.ts";

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;
const CONNECT_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

function toProjectName(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "my-startup"
  );
}

function toTitle(name: string): string {
  return name
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function fallbackPackageManager(): PackageManager {
  const agent = process.env.npm_config_user_agent ?? "";
  if (agent.startsWith("yarn")) return "yarn";
  if (agent.startsWith("bun")) return "bun";
  if (agent.startsWith("npm")) return "npm";
  return which("bun") ? "bun" : "npm";
}

// Without `packageManager`, Vercel picks a pnpm or yarn major by the project's
// creation date, which need not be the release that wrote the lockfile. npm
// and bun are chosen by their lockfiles, so only these two are pinned.
async function packageManagerVersion(
  packageManager: PackageManager,
  detect = false,
): Promise<string | undefined> {
  if (packageManager !== "pnpm" && packageManager !== "yarn") return undefined;
  const invoked = (process.env.npm_config_user_agent ?? "").match(
    /^(pnpm|yarn)\/(\d+\.\d+\.\d+)\b/,
  );
  if (invoked?.[1] === packageManager) return invoked[2];
  // Outside any project, so a `packageManager` pin in the working directory
  // cannot swap in a different release.
  const result = await run(packageManager, ["--version"], {
    cwd: tmpdir(),
    // A Corepack shim alone doesn't mean pnpm is installed.
    env: detect ? { COREPACK_ENABLE_NETWORK: "0" } : undefined,
    timeoutMs: 15_000,
  });
  const version = result.stdout.trim();
  return result.code === 0 && /^\d+\.\d+\.\d+$/.test(version)
    ? version
    : undefined;
}

async function choosePackageManager(requested?: PackageManager) {
  // npx sets the npm user agent even when pnpm is available locally.
  if (!requested && which("pnpm")) {
    const version = await packageManagerVersion("pnpm", true);
    if (version) return { packageManager: "pnpm" as const, version };
  }
  const packageManager = requested ?? fallbackPackageManager();
  return {
    packageManager,
    version: await packageManagerVersion(packageManager),
  };
}

export async function createCommand(args: ParsedArgs): Promise<number> {
  const assumeYes = flagBool(args, "yes") === true;
  const asJson = flagBool(args, "json") === true;
  const interactive =
    isInteractive() && !assumeYes && (!asJson || Boolean(process.stderr.isTTY));
  // --json only has a plan to print, so it implies a dry run.
  const dryRun = asJson || flagBool(args, "dry-run") === true;
  if (asJson) {
    narrateToStderr();
    if (interactive)
      setPromptStreams({ input: process.stdin, output: process.stderr });
  }

  // Checked before anything is resolved so a bad value never reaches the plan.
  const packageManagerFlag = flagString(args, "package-manager");
  if (
    packageManagerFlag !== undefined &&
    !(PACKAGE_MANAGERS as readonly string[]).includes(packageManagerFlag)
  ) {
    throw new ArgError(
      `--package-manager must be one of ${PACKAGE_MANAGERS.join(", ")}; got "${packageManagerFlag}".`,
    );
  }
  const connectNameFlag = flagString(args, "connect-name");
  if (
    connectNameFlag !== undefined &&
    !CONNECT_NAME_PATTERN.test(connectNameFlag)
  ) {
    throw new ArgError(
      "--connect-name accepts letters, digits, dot, dash, and underscore only.",
    );
  }

  // Without a terminal nobody can be asked, and a script that did not say
  // --yes may not mean to generate anything (a mistyped command, for one).
  if (!isInteractive() && !assumeYes && !dryRun) {
    failure(
      "No terminal to ask in, so nothing was written.",
      "Pass --yes to generate with the defaults, or --dry-run to preview the plan.",
    );
    return 1;
  }

  if (!interactive && !asJson) intro("create");

  const modeFlag = flagString(args, "mode");
  if (
    modeFlag !== undefined &&
    !["internal", "subscription"].includes(modeFlag)
  )
    throw new ArgError("--mode must be internal or subscription.");
  const featureFlag = flagList(args, "features");
  const allFeatures = flagBool(args, "all-features");
  let destinationInput = args.positional[0] ?? flagString(args, "dir");
  const noIntegrations = flagBool(args, "no-integrations") === true;
  const allIntegrations = flagBool(args, "all-integrations") === true;
  const integrationFlag = flagList(args, "integrations");
  const askMode = interactive && !modeFlag && !featureFlag && !allFeatures;
  const askIntegrations =
    interactive && !noIntegrations && !allIntegrations && !integrationFlag;
  const flow: CreateStage[] = [];
  if (askMode) flow.push("Mode");
  if (interactive && destinationInput === undefined) flow.push("Project");
  if (askIntegrations) flow.push("Integrations");
  flow.push("Review");
  // Preserve the original noninteractive defaults for scripts without a mode.
  const mode =
    modeFlag ??
    (askMode
      ? await select({
          stage: "Mode",
          flow,
          message: "What are you building?",
          options: [
            {
              value: "subscription",
              label: "A subscription product",
              hint: "Sell access to your assistant with Stripe. Includes a website and blog.",
            },
            {
              value: "internal",
              label: "An internal workspace",
              hint: "Invite your team, share skills and work across your apps. No billing.",
            },
          ],
        })
      : undefined);

  if (destinationInput === undefined) {
    if (!interactive) {
      failure(
        "No destination given.",
        "Pass a directory, for example `npx ai-startup my-startup --yes`.",
      );
      return 1;
    }
    destinationInput = await text({
      stage: "Project",
      flow,
      message: "Project directory",
      hint: "Choose an empty folder or create a new one.",
      placeholder: mode === "internal" ? "./my-workspace" : "./my-startup",
      validate: (value) =>
        value.trim() === "" ? "Give a directory path." : undefined,
    });
  }
  const destination = resolve(process.cwd(), destinationInput);

  try {
    assertDestinationUsable(destination);
  } catch (error) {
    if (readProjectState(destination)) {
      if (
        interactive &&
        !dryRun &&
        flagBool(args, "setup") !== false &&
        (await confirm({
          message: "This project exists. Resume setup?",
          yesLabel: "Resume",
          noLabel: "Cancel",
        }))
      )
        return setupCommand({
          ...args,
          command: "setup",
          positional: [destination],
        });
      failure(
        "This project already exists.",
        `Resume setup with ${resumeCommand(destination)} or extend it with ai-startup add --dir ${destinationInput}.`,
      );
      return 1;
    }
    failure(
      "Destination is not empty.",
      error instanceof Error ? error.message : String(error),
    );
    return 1;
  }

  const projectName =
    flagString(args, "name") ?? toProjectName(basename(destination));
  if (!NAME_PATTERN.test(projectName)) {
    failure(`"${projectName}" is not a usable package name.`);
    return 1;
  }
  const projectTitle = flagString(args, "title") ?? toTitle(projectName);

  /* ---- feature selection ------------------------------------------------- */

  const catalog = loadCatalog();
  const offered = optionalFeatureIds
    .map((id) => featureById[id])
    .filter((feature) => feature !== undefined);
  const recommended = offered
    .filter((feature) => feature.recommended)
    .map((feature) => feature.id);
  let selectedFeatures = allFeatures
    ? [...optionalFeatureIds]
    : (featureFlag ?? recommended);
  if (featureFlag?.includes("internal"))
    throw new ArgError("Use --mode internal to create a workspace.");
  if (mode === "internal") {
    if (featureFlag?.some((id) => id === "blog" || id === "billing"))
      throw new ArgError(
        "Internal workspaces do not include billing or a blog.",
      );
    selectedFeatures = [
      ...selectedFeatures.filter((id) => id !== "blog" && id !== "billing"),
      "internal",
    ];
  } else if (mode === "subscription" && !selectedFeatures.includes("billing")) {
    selectedFeatures = [...selectedFeatures, "billing"];
  }

  /* ---- integrations ------------------------------------------------------ */

  let selectedConnections: string[];
  const eve = new Set(flagList(args, "eve"));
  if (noIntegrations) {
    selectedConnections = [];
  } else if (allIntegrations) {
    selectedConnections = [...connectionIds];
  } else if (integrationFlag) {
    selectedConnections = integrationFlag;
  } else if (interactive) {
    const picked = await pickIntegrations(undefined, flow);
    selectedConnections = picked.connections;
    for (const id of picked.eve) eve.add(id);
  } else {
    selectedConnections = [...defaultConnectionIds];
  }

  const eveIds = [...eve];
  validateEve(eveIds, selectedConnections);
  const unknownConnections = selectedConnections.filter(
    (id) => !Object.hasOwn(connections, id),
  );
  if (unknownConnections.length > 0) {
    failure(
      `Unknown integration(s): ${unknownConnections.join(", ")}.`,
      `Available: ${connectionIds.join(", ")}.`,
    );
    return 1;
  }

  // The integrations page only makes sense with something on it.
  if (
    selectedConnections.length > 0 &&
    !selectedFeatures.includes("integrations")
  ) {
    selectedFeatures = [...selectedFeatures, "integrations"];
  }
  if (selectedConnections.length === 0) {
    selectedFeatures = selectedFeatures.filter((id) => id !== "integrations");
  }

  /* ---- connect name ------------------------------------------------------ */

  const connectName = connectNameFlag ?? projectName;
  const { packageManager, version: managerVersion } =
    await choosePackageManager(
      packageManagerFlag as PackageManager | undefined,
    );

  /* ---- resolve and plan -------------------------------------------------- */

  let generated: Plan;
  try {
    const resolved = resolveFeatures(catalog.features, selectedFeatures);
    generated = plan(resolved, {
      projectName,
      projectTitle,
      connectName,
      packageManager,
      packageManagerVersion: managerVersion,
      connections: selectedConnections,
      base: catalog.base,
      featureTemplates: catalog.featureTemplates,
      connectionCatalog: catalog.connections,
      basePackageJson: readBaseManifest(catalog.templatesRoot),
      anchorBodies: readAnchorBodies(catalog.base.root),
    });
    if (resolved.addedByDependency.length > 0) {
      info(
        `Added because something you picked needs it: ${resolved.addedByDependency.join(", ")}`,
      );
    }
  } catch (error) {
    if (error instanceof ResolveError) {
      failure("That selection cannot be built.", error.message);
      return 1;
    }
    throw error;
  }

  /* ---- show the plan ----------------------------------------------------- */

  if (interactive) {
    const extras = generated.features.filter(
      (id) => optionalFeatureIds.includes(id) || id === "internal",
    );
    const services = generated.connections.map(
      (id) => connections[id]?.name ?? id,
    );
    const review = {
      flow,
      mode: generated.mode,
      install: flagBool(args, "install") !== false,
      git: flagBool(args, "git") !== false && !repositoryRoot(destination),
      name: generated.projectName,
      directory: destinationInput,
      manager: generated.packageManager,
      files: plannedFileCount(generated),
      features: extras.map((id) => featureById[id]?.label ?? id),
      integrations: services,
      eve: eveIds,
      connector: connectName,
    };
    if (dryRun) preview(review);
    else if (
      !(await confirm({
        message:
          flagBool(args, "install") === false
            ? "Create this project?"
            : "Create project and install dependencies?",
        yesLabel: "Create project",
        noLabel: "Cancel",
        review,
      }))
    ) {
      outro("Nothing was written.");
      return 0;
    }
  } else if (!asJson) {
    const summary: Row[] = [
      ["Directory", destinationInput],
      ["Package name", generated.projectName],
      ["Package manager", generated.packageManager],
      ["Files", String(plannedFileCount(generated))],
      [
        "Dependencies",
        `${Object.keys(generated.packageJson.dependencies).length} runtime, ${Object.keys(generated.packageJson.devDependencies).length} dev`,
      ],
      ["Features", generated.features.join(", ")],
      ["Integrations", generated.connections.join(", ") || "none"],
    ];
    if (eveIds.length) summary.push(["Eve", eveIds.join(", ")]);
    table("Project plan", summary);
  }

  if (dryRun) {
    // The plan above says how many files and where they would go. Printing all
    // of them scrolls everything else off the screen, so the full list stays in
    // --json, where something can actually read it.
    if (asJson) {
      const {
        version,
        mode,
        projectName,
        projectTitle,
        packageManager,
        features,
        addedByDependency,
        connections,
        setup,
      } = generated;
      const metadata = {
        cliVersion: VERSION,
        directory: destinationInput,
        fileCount: plannedFileCount(generated),
        sharedSkills: generated.files.flatMap(({ to }) => {
          const name = /^agent\/skills\/([^/]+)\/SKILL\.md$/.exec(to)?.[1];
          return name ? [name] : [];
        }),
        // Interactive terminal steps can be resolved by the coding agent
        // when a team already has access to the Marketplace integration.
        mayRequireUserAction: setup
          .filter((s) => s.kind === "vercel-integration")
          .map((s) => s.id),
        requiresUserAction: [
          ...setup
            .filter((s) => s.interactive && s.kind !== "vercel-integration")
            .map((s) => s.id),
          ...(mode === "internal" ? ["workspace-owner"] : []),
        ],
        deployment: {
          enabled: features.includes("deploy"),
          firstDeploymentMayBeProduction: features.includes("deploy"),
        },
        eve: eveIds,
      };
      const data = flagBool(args, "summary")
        ? {
            version,
            mode,
            projectName,
            projectTitle,
            packageManager,
            features,
            addedByDependency,
            connections,
            setup: setup.map(({ id, title }) => ({ id, title })),
          }
        : generated;
      process.stdout.write(
        `${JSON.stringify({ ...data, ...metadata }, null, 2)}\n`,
      );
    }
    if (!asJson) outro("Dry run. No files changed.");
    return 0;
  }

  /* ---- write ------------------------------------------------------------- */

  if (eve.size && flagBool(args, "install") === false)
    throw new ArgError(
      "Eve needs to install dependencies. Omit --no-install or add the items later with ai-startup add.",
    );
  const items = await prepareEve(destination, eveIds);
  if (!interactive) line();
  const writing = spinner("Creating project", interactive);
  let result: ExecuteResult;
  try {
    result = execute(generated, {
      destination,
      catalog,
      engines: readBaseManifest(catalog.templatesRoot).engines,
      onProgress: (message) => {
        if (interactive || flagBool(args, "verbose")) writing.update(message);
      },
    });
  } catch (error) {
    writing.stop("Generation failed", "failure");
    failure(
      "Nothing usable was produced.",
      error instanceof Error ? error.message : String(error),
    );
    log(
      `Inspect and remove ${destination} yourself; this CLI does not delete directories it may not own.`,
    );
    return 1;
  }
  writing.stop(`Wrote ${result.fileCount} files to ${destinationInput}`);
  if (!interactive && result.generatedSecrets.length > 0) {
    log(
      `Saved ${result.generatedSecrets.join(", ")} in .env.local (0600, git-ignored).`,
    );
  }

  /* ---- install ----------------------------------------------------------- */

  const project = { name: projectName, status: ["Files created"] };
  let installed = false;
  const wantsInstall = flagBool(args, "install") !== false;

  if (wantsInstall) {
    const installing = spinner(
      `Installing dependencies with ${packageManager}`,
      interactive,
    );
    const install = await run(packageManager, ["install"], {
      cwd: destination,
      timeoutMs: 15 * 60_000,
    });
    if (install.code === 0) {
      installing.stop("Dependencies installed");
      project.status.push("Dependencies installed");
      installed = true;
    } else {
      installing.stop(
        install.code === 124 ? "Install timed out" : "Install failed",
        "failure",
      );
      log("The project files are intact. Setup can retry the install.");
    }
  } else if (!interactive) {
    log(
      `Skipped install. Run \`${packageManager} install\` when you are ready.`,
    );
  }

  if (wantsInstall && !installed) {
    resumeEve(destination, eveIds);
    outro(`Project created. Resume with ${resumeCommand(destination)}.`);
    return 1;
  }

  /* ---- git --------------------------------------------------------------- */

  let initialized = false;
  const git = flagBool(args, "git");
  if (git !== false && repositoryRoot(destination)) {
    project.status.push(
      repositoryRoot(destination) === destination
        ? "Using existing Git repo"
        : "Inside a parent Git repository",
    );
    if (git) info("Skipped git init.", "Already in a Git repository.");
  } else if (
    (git ?? interactive) &&
    (process.env.GIT_DIR ||
      process.env.GIT_WORK_TREE ||
      process.env.GIT_INDEX_FILE)
  ) {
    warn(
      "Skipped Git initialization because the shell overrides the Git directory, work tree or index.",
    );
  } else if (git ?? interactive) {
    const init = await run("git", ["init", "-q"], { cwd: destination });
    if (init.code === 0) {
      initialized = true;
      project.status.push("Git initialized");
      if (!interactive)
        success(
          "Initialized an empty git repository",
          "Local only. No remote was added and nothing was pushed.",
        );
    } else warn("`git init` failed; carrying on.");
  }

  let slackPending = false;
  if (installed && items.length) {
    const code = await installEve(destination, items, interactive);
    if (code) return code;
    slackPending = eve.has("channel/slack") && pendingSlack(destination);
    if (!slackPending) project.status.push("Eve items installed");
  }

  const github =
    interactive && initialized
      ? await publishToGitHub(
          destination,
          generated,
          items.flatMap((item) => [
            ...("targets" in item ? item.targets : []),
            ...(item.id === "channel/slack" ? ["agent/channels/slack.ts"] : []),
          ]),
        )
      : undefined;
  if (github) project.status.push("Pushed to GitHub");

  /* ---- setup walkthrough -------------------------------------------------- */

  const setupFlag = flagBool(args, "setup");
  const wantsSetup =
    setupFlag ??
    (interactive &&
      (await reviewSetup({ ...project, steps: generated.setup })));

  if (wantsSetup) {
    const state = readProjectState(destination);
    if (state) {
      const outcomes = await runWalkthrough({
        verbose: flagBool(args, "verbose") === true,
        state,
        github,
        reviewed: setupFlag === undefined,
        assumeYes: !interactive,
        skipInstall: !wantsInstall,
        dryRun: false,
      });
      printOutcomes(outcomes, state);
      if (github) {
        const status = outcomes.find(
          (step) => step.id === "vercel-link",
        )?.deployOnPush;
        info(
          `GitHub · https://github.com/${github}`,
          `Deploy on push · ${status ?? "Unverified"}`,
        );
      }
      if (setupIncomplete(outcomes)) {
        outro(
          `${bold(generated.projectTitle)} was created. Setup is incomplete.`,
        );
        return 1;
      }
      if (outcomes.some((step) => step.status === "stopped")) {
        outro(`${bold(generated.projectTitle)} was created. Setup paused.`);
        return 0;
      }
    }
  }

  if (github && !wantsSetup)
    info(
      `GitHub · https://github.com/${github}`,
      "Deploy on push · Vercel setup deferred",
    );

  /* ---- what next ---------------------------------------------------------- */

  const directory =
    isAbsolute(destinationInput) || destinationInput.startsWith(".")
      ? destinationInput
      : `./${destinationInput}`;
  const cdTarget = /^[\w@./:=-]+$/.test(directory)
    ? directory
    : `'${directory.replaceAll("'", "'\\''")}'`;
  ready(
    generated.projectTitle,
    [
      `cd ${cdTarget}`,
      ...(!installed ? [formatCommand(packageManager, ["install"])] : []),
      ...(!wantsSetup ? [cliCommand(["setup"])] : []),
      ...(mode === "internal"
        ? [formatCommand(packageManager, ["run", "workspace:owner"])]
        : []),
      formatCommand(packageManager, ["run", "dev"]),
    ],
    slackPending ? "Slack setup is pending." : undefined,
  );
  return 0;
}
