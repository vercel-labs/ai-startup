// The `create` flow: ask, resolve, plan, show the plan, write, install, and
// hand off to the setup walkthrough. Generation is offline and reversible up
// to the moment the first file is written; nothing here provisions anything.

import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import { type Feature, ResolveError } from "@ai-startup/feature-kit";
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
import { formatCommand, run, which } from "../setup/process.ts";
import {
  printOutcomes,
  readProjectState,
  runWalkthrough,
} from "../setup/walkthrough.ts";
import { bold, dim } from "../tui/ansi.ts";
import {
  bullet,
  failure,
  field,
  heading,
  info,
  intro,
  line,
  log,
  narrateToStderr,
  note,
  outro,
  spinner,
  success,
  warn,
} from "../tui/output.ts";
import {
  type Choice,
  confirm,
  isInteractive,
  multiselect,
  select,
  text,
} from "../tui/prompt.ts";
import { VERSION } from "../version.ts";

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
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

function detectPackageManager(): PackageManager {
  const agent = process.env.npm_config_user_agent ?? "";
  if (agent.startsWith("pnpm")) return "pnpm";
  if (agent.startsWith("yarn")) return "yarn";
  if (agent.startsWith("bun")) return "bun";
  if (agent.startsWith("npm")) return "npm";
  for (const candidate of ["pnpm", "bun", "npm"] as const) {
    if (which(candidate)) return candidate;
  }
  return "npm";
}

// Without `packageManager`, Vercel picks a pnpm or yarn major by the project's
// creation date, which need not be the release that wrote the lockfile. npm
// and bun are chosen by their lockfiles, so only these two are pinned.
async function packageManagerVersion(
  packageManager: PackageManager,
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
    timeoutMs: 15_000,
  });
  const version = result.stdout.trim();
  return result.code === 0 && /^\d+\.\d+\.\d+$/.test(version)
    ? version
    : undefined;
}

export async function createCommand(args: ParsedArgs): Promise<number> {
  const assumeYes = flagBool(args, "yes") === true;
  const interactive = isInteractive() && !assumeYes;
  const asJson = flagBool(args, "json") === true;
  // --json only has a plan to print, so it implies a dry run.
  const dryRun = asJson || flagBool(args, "dry-run") === true;
  if (asJson) narrateToStderr();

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
      `--connect-name "${connectNameFlag}" is not usable: letters, digits, dot, dash, and underscore only.`,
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

  intro(
    "ai-startup",
    "A deployable AI-native startup, wired to the integrations you pick.",
    {
      badges: [
        "marketing site",
        "authentication",
        "dashboard",
        "eve assistant",
      ],
      meta: `v${VERSION} · offline generation · nothing is provisioned without your approval`,
    },
  );

  /* ---- destination and naming ------------------------------------------- */

  let destinationInput = args.positional[0] ?? flagString(args, "dir");
  if (destinationInput === undefined) {
    if (!interactive) {
      failure(
        "No destination given.",
        "Pass a directory, for example `npx ai-startup my-startup --yes`.",
      );
      return 1;
    }
    destinationInput = await text({
      message: "Where should it go?",
      placeholder: "./my-startup",
      validate: (value) =>
        value.trim() === "" ? "Give a directory path." : undefined,
    });
  }
  const destination = resolve(process.cwd(), destinationInput);

  try {
    assertDestinationUsable(destination);
  } catch (error) {
    failure(
      "Destination is not empty.",
      error instanceof Error ? error.message : String(error),
    );
    return 1;
  }

  const defaultName = toProjectName(basename(destination));
  let projectName = flagString(args, "name") ?? defaultName;
  if (interactive && flagString(args, "name") === undefined) {
    projectName = await text({
      message: "Project name",
      placeholder: defaultName,
      hint: "lowercase, used as the package name",
      validate: (value) =>
        NAME_PATTERN.test(value)
          ? undefined
          : "Lowercase letters, digits, and dashes only.",
    });
  }
  if (!NAME_PATTERN.test(projectName)) {
    failure(`"${projectName}" is not a usable package name.`);
    return 1;
  }
  const projectTitle = flagString(args, "title") ?? toTitle(projectName);

  /* ---- feature selection ------------------------------------------------- */

  const catalog = loadCatalog();
  const offered = optionalFeatureIds.map((id) => featureById[id]!);
  // Pre-checked in the selector and taken as-is without a terminal. Billing
  // is offered but off by default: without it the dashboard is an auth wall,
  // with it every user picks a plan first.
  const recommended = offered
    .filter((feature) => feature.recommended)
    .map((feature) => feature.id);

  let selectedFeatures: string[];
  const featureFlag = flagList(args, "features");
  if (flagBool(args, "all-features") === true) {
    selectedFeatures = offered.map((feature) => feature.id);
  } else if (featureFlag) {
    selectedFeatures = featureFlag;
  } else if (interactive) {
    // The catalog is ordered by what builds on what, not by theme, so a group
    // can appear in it twice. Collecting the groups first keeps each heading
    // to one appearance in the list.
    const grouped = new Map<string, Feature[]>();
    for (const feature of offered) {
      const existing = grouped.get(feature.group);
      if (existing) existing.push(feature);
      else grouped.set(feature.group, [feature]);
    }
    const choices: Array<Choice<string>> = [];
    for (const [group, members] of grouped) {
      choices.push({
        value: `__${group}`,
        label: groupLabel(group),
        separator: true,
      });
      for (const feature of members) {
        choices.push({
          value: feature.id,
          label: feature.label,
          hint: feature.description,
        });
      }
    }
    selectedFeatures = await multiselect({
      message: "What should be in it?",
      options: choices,
      initialValues: recommended,
    });
  } else {
    selectedFeatures = recommended;
  }

  /* ---- integrations ------------------------------------------------------ */

  let selectedConnections: string[];
  const integrationFlag = flagList(args, "integrations");
  if (flagBool(args, "no-integrations") === true) {
    selectedConnections = [];
  } else if (flagBool(args, "all-integrations") === true) {
    selectedConnections = [...connectionIds];
  } else if (integrationFlag) {
    selectedConnections = integrationFlag;
  } else if (interactive) {
    line();
    log(
      "Integrations let a signed-in user connect their own accounts, so the assistant can work in them on that person's behalf. Each one needs a Vercel Connect connector, which the setup walkthrough creates for you.",
    );
    selectedConnections = await multiselect({
      message: "Which integrations should the assistant support?",
      options: connectionIds.map((id) => ({
        value: id,
        label: connections[id]!.name,
        hint: connections[id]!.description,
      })),
      initialValues: [...defaultConnectionIds],
    });
  } else {
    selectedConnections = [...defaultConnectionIds];
  }

  const unknownConnections = selectedConnections.filter(
    (id) => !connections[id],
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

  let connectName = connectNameFlag ?? projectName;
  if (
    selectedConnections.length > 0 &&
    interactive &&
    connectNameFlag === undefined
  ) {
    connectName = await text({
      message: "Connector name",
      placeholder: projectName,
      hint: "connector UIDs become <service>/<name>",
      validate: (value) =>
        CONNECT_NAME_PATTERN.test(value)
          ? undefined
          : "Letters, digits, dot, dash, and underscore only.",
    });
  }

  const packageManager =
    (packageManagerFlag as PackageManager | undefined) ??
    (interactive
      ? await select<PackageManager>({
          message: "Package manager",
          options: (["pnpm", "npm", "bun", "yarn"] as const).map((id) => ({
            value: id,
            label: id,
            hint: which(id) ? "installed" : "not found on PATH",
            disabled: which(id) ? undefined : "not installed",
          })),
          initialValue: detectPackageManager(),
        })
      : detectPackageManager());

  /* ---- resolve and plan -------------------------------------------------- */

  let generated: Plan;
  try {
    const resolved = resolveFeatures(catalog.features, selectedFeatures);
    generated = plan(resolved, {
      projectName,
      projectTitle,
      connectName,
      packageManager,
      packageManagerVersion: await packageManagerVersion(packageManager),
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

  const summary = [
    field("Directory", destination),
    field("Package name", generated.projectName),
    field("Package manager", generated.packageManager),
    field("Files", String(plannedFileCount(generated))),
    field(
      "Dependencies",
      `${Object.keys(generated.packageJson.dependencies).length} runtime, ${Object.keys(generated.packageJson.devDependencies).length} dev`,
    ),
    "",
    field("Included", generated.features.join(", ")),
    field(
      "Integrations",
      generated.connections.length > 0
        ? generated.connections.join(", ")
        : "none",
    ),
  ].join("\n");
  note("Plan", summary);

  if (dryRun) {
    // The plan above says how many files and where they would go. Printing all
    // of them scrolls everything else off the screen, so the full list stays in
    // --json, where something can actually read it.
    if (asJson) {
      process.stdout.write(`${JSON.stringify(generated, null, 2)}\n`);
    }
    outro(
      `${bold("Dry run.")} Nothing was written and no network call was made.`,
    );
    return 0;
  }

  if (interactive) {
    const go = await confirm({
      message: `Create ${generated.projectName} in ${destination}?`,
      initialValue: true,
    });
    if (!go) {
      outro("Nothing was written.");
      return 0;
    }
  }

  /* ---- write ------------------------------------------------------------- */

  const writing = spinner("Generating");
  let result: ExecuteResult;
  try {
    result = execute(generated, {
      destination,
      catalog,
      engines: readBaseManifest(catalog.templatesRoot).engines,
      onProgress: (message) => writing.update(message),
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
  writing.stop(`Wrote ${result.fileCount} files to ${destination}`);
  if (result.generatedSecrets.length > 0) {
    log(
      `Generated ${result.generatedSecrets.join(", ")} into .env.local (mode 0600, git-ignored). The value was not printed.`,
    );
  }

  /* ---- install ----------------------------------------------------------- */

  let installed = false;
  const wantsInstall =
    flagBool(args, "install") ??
    (interactive
      ? await confirm({
          message: `Install dependencies with ${packageManager}?`,
          initialValue: true,
        })
      : true);

  if (wantsInstall) {
    const installing = spinner(
      `Installing dependencies with ${packageManager}`,
    );
    const install = await run(packageManager, ["install"], {
      cwd: destination,
      timeoutMs: 15 * 60_000,
    });
    if (install.code === 0) {
      installing.stop("Dependencies installed");
      installed = true;
    } else {
      installing.stop("Install failed", "failure");
      log(install.stderr.trim().split("\n").slice(-10).join("\n"));
      log(
        `The source is fine. Run \`${packageManager} install\` in ${destination} yourself.`,
      );
    }
  } else {
    log(
      `Skipped install. Run \`${packageManager} install\` when you are ready.`,
    );
  }

  /* ---- git --------------------------------------------------------------- */

  const wantsGit =
    flagBool(args, "git") ??
    (interactive
      ? await confirm({
          message: "Initialize a local git repository?",
          initialValue: !insideRepository(destination),
        })
      : false);

  if (wantsGit) {
    if (insideRepository(destination)) {
      warn(
        "Skipped git init.",
        "This directory is already inside a repository; creating a nested one is almost never what you want.",
      );
    } else {
      const init = await run("git", ["init", "-q"], { cwd: destination });
      if (init.code === 0)
        success(
          "Initialized an empty git repository",
          "Local only. No remote was added and nothing was pushed.",
        );
      else warn("`git init` failed; carrying on.");
    }
  }

  /* ---- setup walkthrough -------------------------------------------------- */

  const wantsSetup =
    flagBool(args, "setup") ??
    (interactive
      ? await confirm({
          message: "Walk through Vercel setup now?",
          initialValue: true,
          yesLabel: "Yes, set it up",
          noLabel: "Later",
        })
      : false);

  let setupFailed = false;
  if (wantsSetup) {
    const state = readProjectState(destination);
    if (state) {
      const outcomes = await runWalkthrough({
        state,
        assumeYes: !interactive,
        dryRun: false,
      });
      printOutcomes(outcomes);
      setupFailed = outcomes.some((outcome) => outcome.status === "failed");
    }
  }

  /* ---- what next ---------------------------------------------------------- */

  heading("Next");
  const directory =
    isAbsolute(destinationInput) || destinationInput.startsWith(".")
      ? destinationInput
      : `./${destinationInput}`;
  const cdTarget = /^[\w@./:=-]+$/.test(directory)
    ? directory
    : `'${directory.replaceAll("'", "'\\''")}'`;
  bullet(bold(`cd ${cdTarget}`));
  if (!installed) bullet(bold(formatCommand(packageManager, ["install"])));
  if (!wantsSetup)
    bullet(`${bold("npx ai-startup setup")}  ${dim("— guided Vercel setup")}`);
  bullet(
    `${bold(formatCommand(packageManager, ["run", "dev"]))}  ${dim("— http://localhost:3000")}`,
  );
  bullet("SETUP.md has the full checklist, including anything skipped above.");
  if (setupFailed) {
    log(
      "Fix the setup failures above and run `npx ai-startup setup`; completed steps are detected and skipped.",
    );
    outro(`${bold(generated.projectTitle)} was generated, but setup failed.`);
    return 1;
  }
  outro(`${bold(generated.projectTitle)} is ready.`);
  return 0;
}

function insideRepository(directory: string): boolean {
  let current = resolve(directory);
  for (;;) {
    if (existsSync(resolve(current, ".git"))) return true;
    const parent = resolve(current, "..");
    if (parent === current) return false;
    current = parent;
  }
}

function groupLabel(group: string): string {
  switch (group) {
    case "content":
      return "Pages";
    case "insight":
      return "Measurement";
    case "security":
      return "Protection";
    case "agent":
      return "Assistant";
    case "billing":
      return "Billing";
    case "core":
      return "Platform";
    default:
      return group;
  }
}
