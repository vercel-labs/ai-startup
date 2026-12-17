import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  ArgError,
  flagBool,
  flagList,
  flagString,
  type ParsedArgs,
} from "../args.ts";
import { connectionIds, connections } from "../catalog/connections.ts";
import {
  eveCatalog,
  eveInstallArgs,
  installEve,
  pendingSlack,
  prepareEve,
  resumeEve,
  validateEve,
} from "../catalog/eve.ts";
import { featureById, optionalFeatureIds } from "../catalog/features.ts";
import {
  type Additions,
  json,
  openProject,
  planAdd,
  stateFile,
} from "../engine/add.ts";
import { pageIssue } from "../engine/pages.ts";
import { cliCommand, run } from "../setup/process.ts";
import { pickIntegrations } from "../tui/integrations.ts";
import type { Row } from "../tui/layout.ts";
import {
  command,
  failure,
  heading,
  info,
  intro,
  log,
  narrateToStderr,
  outro,
  spinner,
  success,
  table,
  warn,
  withProgress,
} from "../tui/output.ts";
import { featurePreviews } from "../tui/previews.ts";
import {
  confirm,
  isInteractive,
  multiselect,
  select,
  text,
} from "../tui/prompt.ts";

async function pick(
  existing: Additions,
  request: Additions,
  category?: string,
) {
  const internal = existing.features.includes("internal");
  const available = optionalFeatureIds.filter(
    (id) =>
      !existing.features.includes(id) &&
      !(internal && ["billing", "blog"].includes(id)),
  );
  let action = category;
  if (!action) {
    const loading = spinner("Loading the add catalog", true);
    const registry = await eveCatalog().catch(() => []);
    loading.stop(
      registry.length
        ? "Loaded the add catalog"
        : "Showing built-in options. Eve registry unavailable.",
    );
    const selected = await multiselect<string>({
      message: "What would you like to add?",
      searchable: true,
      maxVisible: 8,
      options: [
        ...connectionIds
          .filter(
            (id) =>
              !existing.connections.includes(id) &&
              !existing.eve.includes(`connection/${id}`),
          )
          .map((id) => ({
            value: id,
            label: connections[id]?.name ?? id,
            group: "Personal connection",
            hint: connections[id]?.description,
          })),
        {
          value: "page",
          label: internal ? "Dashboard page" : "Page",
          action: true,
          hint: "Choose an address for the new page.",
        },
        ...available.map((id) => ({
          value: id,
          label: featureById[id]?.label ?? id,
          group: "Feature",
          hint: featureById[id]?.description,
        })),
        ...registry
          .filter(
            (item) =>
              !existing.eve.includes(item.id) &&
              !existing.connections.some(
                (id) => item.id === `connection/${id}`,
              ),
          )
          .map((item) => ({
            value: item.id,
            label: `${item.name} (${item.id.split("/")[0]})`,
            group: item.id,
            hint: `${item.description} Installed for the whole agent. Review access before deployment.`,
          })),
      ],
    });
    for (const item of selected) {
      if (item === "page") action = "page";
      else if (connectionIds.includes(item)) request.connections.push(item);
      else if (item.includes("/")) request.eve.push(item);
      else request.features.push(item);
    }
  }
  if (action === "integrations")
    Object.assign(request, await pickIntegrations(existing));
  if (action === "features" && available.length)
    request.features = await multiselect({
      message: "Add features",
      options: available.map((id) => ({
        value: id,
        label: featureById[id]?.label ?? id,
        hint: featureById[id]?.description,
        preview: featurePreviews[id],
      })),
    });
  if (action === "page") {
    const prefix = internal
      ? "dashboard/"
      : await select({
          message: "Where should this page appear?",
          options: [
            {
              label: "Public site",
              value: "",
              hint: "Visible to everyone. Linked from the header.",
            },
            {
              label: "Dashboard",
              value: "dashboard/",
              hint: "Requires sign-in. Linked from the sidebar.",
            },
          ],
        });
    const slug = await text({
      message: "Page address",
      hint: `For example, /${prefix}team-updates`,
      validate: (value) =>
        pageIssue(prefix + value) ??
        (value.includes("/") ? "Use one slug." : undefined),
    });
    request.pages.push(prefix + slug);
  }
}

function requested(args: ParsedArgs): Additions {
  for (const name of args.flags.keys()) {
    if (
      ![
        "yes",
        "json",
        "dry-run",
        "dir",
        "features",
        "integrations",
        "pages",
        "eve",
        "all-features",
        "all-integrations",
        "install",
        "no-install",
        "verbose",
      ].includes(name)
    )
      throw new ArgError(`--${name} is not available with add.`);
  }
  const request = {
    features: flagBool(args, "all-features")
      ? [...optionalFeatureIds]
      : (flagList(args, "features") ?? []),
    connections: flagBool(args, "all-integrations")
      ? [...connectionIds]
      : (flagList(args, "integrations") ?? []),
    pages: flagList(args, "pages") ?? [],
    eve: flagList(args, "eve") ?? [],
  };
  if (args.positional[0] === "page") {
    if (args.positional.length < 2)
      throw new ArgError(
        "Specify a page, for example ai-startup add page about.",
      );
    request.pages.push(...args.positional.slice(1));
  } else
    for (const item of args.positional) {
      if (connectionIds.includes(item)) request.connections.push(item);
      else if (item.includes("/")) request.eve.push(item);
      else request.features.push(item);
    }
  return request;
}

export async function addCommand(args: ParsedArgs) {
  const root = resolve(flagString(args, "dir") ?? ".");
  const asJson = flagBool(args, "json");
  if (asJson) narrateToStderr();
  const dry = asJson || flagBool(args, "dry-run");
  const interactive = isInteractive() && !flagBool(args, "yes") && !asJson;
  const category =
    interactive && args.positional.length === 1
      ? new Map([
          ["connections", "integrations"],
          ["features", "features"],
          ["pages", "page"],
          ["page", "page"],
        ]).get(args.positional[0] ?? "")
      : undefined;
  const request = requested(category ? { ...args, positional: [] } : args);
  if (!interactive && !dry && !flagBool(args, "yes"))
    throw new ArgError(
      "Pass --yes to apply additions without a terminal, or --json to preview.",
    );
  const project = openProject(root);
  if (
    project.selected.features.includes("internal") &&
    flagBool(args, "all-features")
  )
    request.features = request.features.filter(
      (id) => !["billing", "blog"].includes(id),
    );
  if (!asJson) intro("add", project.state.projectName);
  if (!Object.values(request).some((list) => list.length)) {
    if (!interactive)
      throw new ArgError(
        "Specify what to add, for example ai-startup add blog --json.",
      );
    await pick(project.selected, request, category);
  }
  validateEve(
    [...project.selected.eve, ...request.eve],
    [...project.selected.connections, ...request.connections],
  );
  const { added, files, install, warnings } = planAdd(project, request);
  const { packageManager } = project.state;
  if (added.eve.length && !files.includes(stateFile)) files.push(stateFile);
  const needsInstall =
    install ||
    (added.eve.length > 0 &&
      !existsSync(join(root, "node_modules", ".bin", "eve")));
  const doInstall = flagBool(args, "install") !== false;
  const commands = [
    ...(needsInstall && doInstall ? [`${packageManager} install`] : []),
    ...(doInstall
      ? added.eve.flatMap((id) => {
          const slack = id === "channel/slack";
          const pending = slack && project.metadata.pendingEve?.includes(id);
          return [
            ...(pending
              ? []
              : [`eve ${eveInstallArgs(id, interactive).join(" ")}`]),
            ...(slack && interactive
              ? ["eve add channel/slack --skip-install"]
              : []),
          ];
        })
      : []),
  ];
  if (asJson) {
    process.stdout.write(
      json({
        root,
        added,
        files,
        commands,
        warnings,
        pendingEve: project.metadata.pendingEve ?? [],
      }),
    );
    return 0;
  }
  if (!files.length && !added.eve.length) {
    outro("Nothing to add. No files changed.");
    return 0;
  }
  const changes: Row[] = [
    ["Pages", added.pages.map((page) => `/${page}`).join(", ")],
    [
      "Features",
      added.features.map((id) => featureById[id]?.label ?? id).join(", "),
    ],
    ["Integrations", added.connections.join(", ")],
    ["Eve", added.eve.join(", ")],
    ["Project files", String(files.length)],
  ];
  table(
    "Planned changes",
    changes.filter(([, value]) => value),
  );
  if (commands.length) {
    heading("Commands");
    command(commands);
  }
  for (const warning of warnings) warn(warning);
  if (added.features.includes("billing"))
    warn(
      "Billing requires Stripe and a plan selection before users can enter the dashboard.",
    );
  if (added.eve.length)
    info(
      "Eve installs agent code and dependencies separately. Review shared credentials and permissions before deployment.",
    );
  if (dry) {
    if (files.length) heading("Files to update");
    for (const file of files) log(file);
    outro("Dry run. No files changed.");
    return 0;
  }
  if (!doInstall && added.eve.length)
    throw new ArgError(
      "Eve needs to install dependencies. Omit --no-install or preview with --json.",
    );
  const items = await prepareEve(root, added.eve, project.metadata.pendingEve);
  if (
    interactive &&
    !(await confirm({
      message: "Apply these additions?",
      yesLabel: "Add",
      noLabel: "Cancel",
    }))
  ) {
    outro("Nothing was written.");
    return 0;
  }
  project.changes.commit();
  if (project.changes.files.length)
    success(`Updated ${project.changes.files.length} project files.`);
  if (needsInstall && doInstall) {
    log(`${packageManager} install`);
    const result = await withProgress(
      "Installing project dependencies",
      run(packageManager, ["install"], {
        cwd: root,
        timeoutMs: 15 * 60_000,
      }),
    );
    if (result.code !== 0) {
      failure(
        `Dependency installation failed. Files are intact. Retry with ${packageManager} install.`,
      );
      resumeEve(root, added.eve);
      return 1;
    }
  } else if (needsInstall)
    info(`Run ${packageManager} install to install the new dependencies.`);
  const code = await installEve(root, items, interactive);
  if (
    added.connections.length ||
    added.features.some((id) => ["billing", "deploy"].includes(id))
  )
    info(`Configure new services with ${cliCommand(["setup", root])}`);
  if (!code) {
    for (const path of added.pages)
      info(
        `Open /${path} and edit app/${path.startsWith("dashboard/") ? "" : "(marketing)/"}${path}/page.tsx.`,
      );
    outro(
      added.eve.includes("channel/slack") && pendingSlack(root)
        ? "Local changes complete. Slack setup is pending."
        : "Additions complete.",
    );
  }
  return code;
}
