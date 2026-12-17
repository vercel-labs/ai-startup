import { ResolveError } from "@ai-startup/feature-kit";
import { ArgError, flagBool, parseArgs } from "./args.ts";
import {
  connectionIds,
  connections,
  defaultConnectionIds,
} from "./catalog/connections.ts";
import { eveCatalog } from "./catalog/eve.ts";
import {
  featureById,
  features,
  optionalFeatureIds,
} from "./catalog/features.ts";
import { addCommand } from "./commands/add.ts";
import { createCommand } from "./commands/create.ts";
import { doctorCommand } from "./commands/doctor.ts";
import { ownerCommand } from "./commands/owner.ts";
import { setupCommand } from "./commands/setup.ts";
import { setVerbose } from "./setup/process.ts";
import { readProjectState } from "./setup/walkthrough.ts";
import { renderHelp } from "./tui/help.ts";
import {
  failure,
  intro,
  log,
  narrateToStderr,
  outro,
  table,
} from "./tui/output.ts";
import {
  isInteractive,
  NonInteractiveError,
  PromptCancelledError,
  select,
} from "./tui/prompt.ts";
import { VERSION } from "./version.ts";

/**
 * The catalog as data, for coding agents and the skill's reference generator.
 * Dependency pins and injections are left out: they describe how a feature is
 * built, not what choosing it means.
 */
function catalogJson() {
  return {
    version: VERSION,
    modes: ["subscription", "internal"],
    defaultFeatures: optionalFeatureIds.filter(
      (id) => featureById[id]?.recommended,
    ),
    defaultIntegrations: defaultConnectionIds,
    features: features.map((feature) => ({
      id: feature.id,
      label: feature.label,
      group: feature.group,
      description: feature.description,
      selection: feature.forced
        ? "always"
        : feature.implied
          ? "implied"
          : "optional",
      recommended: feature.recommended === true,
      requires: feature.requires ?? [],
      env: (feature.env ?? []).map((env) => ({
        key: env.key,
        source: env.source,
        required: env.required,
        description: env.description,
      })),
      setup: (feature.setup ?? []).map((step) => ({
        id: step.id,
        title: step.title,
        kind: step.kind,
        needsBrowser: step.interactive === true,
        optional: step.optional === true,
        detail: step.detail,
      })),
    })),
    integrations: Object.values(connections).map((connection) => ({
      id: connection.id,
      name: connection.name,
      description: connection.description,
      recommended: defaultConnectionIds.includes(connection.id),
      method: connection.method,
      byoOAuth: connection.byoOAuth === true,
      oauthDocsUrl: connection.oauthDocsUrl,
      notes: connection.notes,
    })),
  };
}

function listCommand(asJson: boolean): number {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(catalogJson(), null, 2)}\n`);
    return 0;
  }
  intro("list", "Built-in catalog");
  table(
    "Always included",
    features
      .filter((feature) => feature.forced)
      .map((feature) => [feature.label, feature.description]),
  );
  table(
    "Optional features  --features <IDS>",
    optionalFeatureIds.map((id) => {
      const feature = featureById[id];
      if (!feature) throw new Error(`Unknown feature ${id}`);
      return [id, feature.label + (feature.recommended ? " (default)" : "")];
    }),
  );
  table(
    "Integrations  --integrations <IDS>",
    connectionIds.map((id) => {
      const connection = connections[id];
      if (!connection) throw new Error(`Unknown connection ${id}`);
      const extra = connection.byoOAuth
        ? " (requires your own OAuth client)"
        : "";
      return [
        id,
        connection.name +
          (defaultConnectionIds.includes(id) ? " (default)" : "") +
          extra,
      ];
    }),
  );
  outro("Browse all Eve connections, channels and extensions");
  log("npx ai-startup list --registry");
  return 0;
}

export async function main(argv: string[]): Promise<void> {
  let code = 0;
  let topic = "";
  try {
    const args = parseArgs(argv);
    if (flagBool(args, "help") || args.command === "help") {
      process.stdout.write(renderHelp(args));
      process.exitCode = 0;
      return;
    }
    topic = args.command;

    if (flagBool(args, "version") || args.command === "version") {
      process.stdout.write(`${VERSION}\n`);
      process.exitCode = 0;
      return;
    }
    if (
      args.flags.has("summary") &&
      (args.command !== "create" || !flagBool(args, "json"))
    )
      throw new ArgError("Use create --json --summary for a compact preview.");
    if (args.flags.has("agent") && args.command !== "setup")
      throw new ArgError("Use --agent with setup.");
    for (const name of [
      "allow-deploy",
      "wait",
      "open",
      "allow-live-stripe",
      "oauth-file",
    ]) {
      if (args.flags.has(name) && !flagBool(args, "agent"))
        throw new ArgError(`--${name} requires setup --agent.`);
    }
    if (
      args.command !== "owner" &&
      (args.flags.has("email") || args.flags.has("origin"))
    )
      throw new ArgError("Use --email and --origin with owner.");
    if (flagBool(args, "fix") && args.command !== "doctor")
      throw new ArgError("--fix is only available with doctor.");
    if (
      ["doctor", "setup", "owner"].includes(args.command) &&
      args.positional.length > 1
    )
      throw new ArgError("Specify just one project directory.");
    if (args.flags.has("registry") && args.command !== "list")
      throw new ArgError("--registry is only available with list.");
    if (args.flags.has("pages") && args.command !== "add")
      throw new ArgError("Use ai-startup add --pages inside a generated app.");
    if (args.flags.has("eve") && !["create", "add"].includes(args.command))
      throw new ArgError("--eve is available on create and add.");
    if (args.flags.has("mode") && args.command !== "create")
      throw new ArgError("--mode is only available when creating an app.");
    setVerbose(flagBool(args, "verbose") === true);
    if (
      argv.length === 0 &&
      isInteractive() &&
      readProjectState(process.cwd())
    ) {
      args.command = await select({
        message: "What would you like to do with this app?",
        options: [
          { value: "add", label: "Add pages, features or connections" },
          { value: "setup", label: "Resume setup" },
          { value: "doctor", label: "Check the project" },
          {
            value: "list",
            label: "Browse available features and integrations",
          },
          { value: "create", label: "Create another project" },
        ],
      });
    }
    topic = args.command;
    switch (args.command) {
      case "add":
        code = await addCommand(args);
        break;
      case "owner":
        code = await ownerCommand(args);
        break;
      case "doctor":
        code = await doctorCommand(args);
        break;
      case "setup":
        code = await setupCommand(args);
        break;
      case "list":
        if (flagBool(args, "registry")) {
          const items = await eveCatalog();
          if (flagBool(args, "json"))
            process.stdout.write(`${JSON.stringify(items, null, 2)}\n`);
          else {
            intro("list --registry", "Eve catalog");
            for (const kind of ["connection", "extension"]) {
              table(
                kind === "connection" ? "Connections" : "Extensions",
                items
                  .filter((item) => item.id.startsWith(`${kind}/`))
                  .map((item) => [item.id, item.description || item.name]),
              );
            }
            outro("Preview an item in your app");
            if (items[0]) log(`npx ai-startup add ${items[0].id} --dry-run`);
          }
        } else code = listCommand(flagBool(args, "json") === true);
        break;
      default:
        code = await createCommand(args);
    }
  } catch (error) {
    if (error instanceof PromptCancelledError) {
      outro("Cancelled.");
      process.exitCode = 130;
      return;
    }
    narrateToStderr();
    if (error instanceof NonInteractiveError) {
      failure(error.message);
      process.exitCode = 1;
      return;
    }
    if (error instanceof ResolveError) {
      failure(error.message);
      process.exitCode = 1;
      return;
    }
    if (error instanceof ArgError) {
      failure(error.message);
      topic = error.topic ?? topic;
      log(
        `Run npx ai-startup${topic ? ` ${topic}` : ""} --help for usage and examples.`,
      );
      process.exitCode = 2;
      return;
    }
    failure(
      "Unexpected failure.",
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    process.exitCode = 1;
    return;
  }
  process.exitCode = code;
}
