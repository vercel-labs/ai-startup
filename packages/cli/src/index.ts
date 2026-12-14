import { ArgError, flagBool, parseArgs } from "./args.ts";
import {
  connectionIds,
  connections,
  defaultConnectionIds,
} from "./catalog/connections.ts";
import {
  featureById,
  features,
  optionalFeatureIds,
} from "./catalog/features.ts";
import { createCommand } from "./commands/create.ts";
import { setupCommand } from "./commands/setup.ts";
import { bold, cyan, dim, gray } from "./tui/ansi.ts";
import { failure, intro, note, outro } from "./tui/output.ts";
import { NonInteractiveError, PromptCancelledError } from "./tui/prompt.ts";
import { VERSION } from "./version.ts";

const HELP = `
${bold("ai-startup")} — generate a deployable AI-native startup.

${bold("Usage")}
  npx ai-startup [directory] [options]
  npx ai-startup setup [directory]
  npx ai-startup list

${bold("Commands")}
  create   Generate a new app. This is the default.
  setup    Walk through Vercel setup for an app you already generated.
  list     Show the available features and integrations.

${bold("Create options")}
  --name <name>              Package name. Defaults to the directory name.
  --title <title>            Display name used in the UI.
  --features <a,b,c>         Features to include. "none" for the core only.
                             Repeat the flag to add more.
  --integrations <a,b,c>     Integrations to wire up. "none" for none.
                             Defaults to ${defaultConnectionIds.join(", ")}.
  --all-features             Include every optional feature.
  --all-integrations         Include every integration.
  --connect-name <name>      Connector UIDs become <service>/<name>.
                             Letters, digits, dot, dash, and underscore.
  --package-manager <pm>     pnpm | npm | yarn | bun
  --no-install               Do not install dependencies.
  --git / --no-git           Initialize a repository, or do not.
  --setup / --no-setup       Run the guided Vercel setup afterwards.
  --dry-run                  Print the plan and exit. Writes nothing.
  --json                     Print the plan as JSON on stdout. Implies --dry-run.
  -y, --yes                  Non-interactive: accept the defaults. Required
                             to generate when there is no terminal.

${bold("Setup options")}
  -y, --yes                  Run every step without asking. Never signs in,
                             accepts terms, or invents credentials. Required
                             when there is no terminal (or use --dry-run).
  --dry-run                  Show the steps without running any of them.
  --json                     Narrate to stderr; print the step outcomes as
                             JSON on stdout.

${bold("List options")}
  --json                     Print the catalog as JSON.

${bold("Examples")}
  ${cyan("npx ai-startup")}
  ${cyan("npx ai-startup acme --integrations notion,github,stripe")}
  ${cyan("npx ai-startup acme --yes --features blog,analytics --no-integrations")}
  ${cyan("npx ai-startup --dry-run --all-integrations")}
  ${cyan("npx ai-startup setup ./acme")}

${gray("Generation is offline. Nothing is provisioned, deployed, or charged")}
${gray("without you approving the exact command that does it.")}
`;

/**
 * The catalog as data, for coding agents and the skill's reference generator.
 * Dependency pins and injections are left out: they describe how a feature is
 * built, not what choosing it means.
 */
function catalogJson() {
  return {
    version: VERSION,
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
  intro("ai-startup", "What you can pick from.");
  note(
    "Always included",
    features
      .filter((feature) => feature.forced)
      .map(
        (feature) => `${feature.label.padEnd(30)} ${dim(feature.description)}`,
      )
      .join("\n"),
  );
  note(
    "Optional features  --features <ids>",
    optionalFeatureIds
      .map((id) => {
        const feature = featureById[id]!;
        const mark = feature.recommended ? "*" : " ";
        return `${mark} ${id.padEnd(20)} ${feature.label}`;
      })
      .join("\n"),
  );
  note(
    "Integrations  --integrations <ids>",
    connectionIds
      .map((id) => {
        const connection = connections[id]!;
        const extra = connection.byoOAuth
          ? dim("  (needs your own OAuth client)")
          : "";
        const mark = defaultConnectionIds.includes(id) ? "*" : " ";
        return `${mark} ${id.padEnd(20)} ${connection.name}${extra}`;
      })
      .join("\n"),
  );
  outro(`${dim("* = selected by default")}`);
  return 0;
}

export async function main(argv: string[]): Promise<void> {
  let code = 0;
  try {
    const args = parseArgs(argv);

    if (flagBool(args, "version") || args.command === "version") {
      process.stdout.write(`${VERSION}\n`);
      process.exitCode = 0;
      return;
    }
    if (flagBool(args, "help") || args.command === "help") {
      process.stdout.write(`${HELP}\n`);
      process.exitCode = 0;
      return;
    }

    switch (args.command) {
      case "setup":
        code = await setupCommand(args);
        break;
      case "list":
        code = listCommand(flagBool(args, "json") === true);
        break;
      default:
        code = await createCommand(args);
    }
  } catch (error) {
    if (error instanceof PromptCancelledError) {
      outro("Cancelled. Nothing was written.");
      process.exitCode = 130;
      return;
    }
    if (error instanceof NonInteractiveError) {
      failure(error.message);
      process.exitCode = 1;
      return;
    }
    if (error instanceof ArgError) {
      failure(error.message);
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
