// Turns a plan into files. Everything that can fail is checked before the
// first write, so a refusal leaves the target directory exactly as it was.
// Secrets are minted here and never travel through the plan, the logs, or the
// snapshots.

import { randomBytes, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { EnvVar } from "@ai-startup/feature-kit";
import { ResolveError } from "@ai-startup/feature-kit";
import {
  listenForwardArgv,
  paidTiers,
  priceCreateArgv,
  priceLookupArgv,
  productCreateArgv,
  WEBHOOK_PATH,
  webhookEndpointArgv,
} from "../catalog/billing.ts";
import { CONNECT_REDIRECT_URI, connectorArgv } from "../catalog/connections.ts";
import { formatCommand } from "../setup/process.ts";
import { VERSION } from "../version.ts";
import type { Catalog } from "./catalog.ts";
import { applyRegion } from "./inject.ts";
import { underRoot } from "./paths.ts";
import { type Plan, TOKENS } from "./plan.ts";

export interface ExecuteOptions {
  destination: string;
  catalog: Catalog;
  engines?: Record<string, string>;
  /** Report progress without assuming a terminal. */
  onProgress?: (message: string) => void;
}

export interface ExecuteResult {
  destination: string;
  fileCount: number;
  /** Keys whose values were minted locally; values are deliberately absent. */
  generatedSecrets: string[];
  envLocalPath: string;
}

/** Entries that do not make a directory "occupied" for our purposes. */
const IGNORABLE = new Set([".DS_Store", ".git", "Thumbs.db"]);

// Written by execute() next to the template and generated files.
const PROJECT_FILES = [
  "package.json",
  ".env.example",
  ".env.local",
  "SETUP.md",
  ".ai-startup.json",
] as const;

export function plannedFileCount(plan: Plan): number {
  return plan.files.length + plan.generated.length + PROJECT_FILES.length;
}

export function assertDestinationUsable(destination: string): void {
  const target = resolve(destination);
  if (!existsSync(target)) return;
  const entries = readdirSync(target).filter((name) => !IGNORABLE.has(name));
  if (entries.length > 0) {
    throw new ResolveError(
      `${target} already contains ${entries.length} entr${entries.length === 1 ? "y" : "ies"}. Choose an empty directory; nothing was written.`,
    );
  }
}

// The title is free text, so templates may only use it as a whole
// double-quoted string literal (`{"…"}` in JSX), which is replaced by an
// escaped literal. The name and connect name are validated to plain
// characters, so they can go anywhere.
const QUOTED_TITLE = `"${TOKENS.projectTitle}"`;

export function substitute(text: string, plan: Plan, file: string): string {
  const titled = text.replaceAll(
    QUOTED_TITLE,
    JSON.stringify(plan.projectTitle),
  );
  if (titled.includes(TOKENS.projectTitle)) {
    throw new ResolveError(
      `${file} uses ${TOKENS.projectTitle} outside a quoted string literal, where the title cannot be escaped.`,
    );
  }
  return titled
    .replaceAll(TOKENS.projectName, plan.projectName)
    .replaceAll(TOKENS.connectName, plan.connectName);
}

/** Free text as markdown that renders as itself. */
function markdownText(text: string): string {
  return text.replace(/[\\`*_{}[\]<>()#+!|~]/g, "\\$&");
}

export function execute(plan: Plan, options: ExecuteOptions): ExecuteResult {
  const target = resolve(options.destination);
  const progress = options.onProgress ?? (() => {});

  // ---- preflight -----------------------------------------------------------
  assertDestinationUsable(target);
  const sources = new Map<string, string>();
  const rendered = new Map<string, string>();
  for (const file of plan.files) {
    const root =
      file.owner === "base"
        ? options.catalog.base.root
        : options.catalog.featureTemplates.get(file.owner)?.root;
    if (!root) {
      throw new ResolveError(`No template root for "${file.owner}".`, [
        file.owner,
      ]);
    }
    const from = join(root, file.from);
    if (!existsSync(from)) {
      throw new ResolveError(`Template file missing: ${from}`);
    }
    sources.set(file.to, from);
    underRoot(target, file.to);
    if (file.text) {
      rendered.set(
        file.to,
        substitute(readFileSync(from, "utf8"), plan, file.to),
      );
    }
  }
  const generated = plan.generated.map((file) => {
    underRoot(target, file.to);
    return { ...file, contents: substitute(file.contents, plan, file.to) };
  });

  const anchorTargets = new Set(plan.anchors.map((entry) => entry.file));
  for (const file of anchorTargets) {
    if (!sources.has(file)) {
      throw new ResolveError(
        `Plan injects into ${file} but no template provides it.`,
      );
    }
  }

  // ---- writes --------------------------------------------------------------
  mkdirSync(target, { recursive: true });

  progress(`Copying ${plan.files.length} template files`);
  for (const file of plan.files) {
    const from = sources.get(file.to);
    if (!from)
      throw new ResolveError(`Missing template source for ${file.to}.`);
    const to = underRoot(target, file.to);
    mkdirSync(dirname(to), { recursive: true });
    const text = rendered.get(file.to);
    if (text !== undefined) {
      writeFileSync(to, text, "utf8");
    } else {
      copyFileSync(from, to);
    }
  }

  progress("Applying feature injections");
  const byFile = new Map<string, Plan["anchors"]>();
  for (const entry of plan.anchors) {
    byFile.set(entry.file, [...(byFile.get(entry.file) ?? []), entry]);
  }
  for (const [file, entries] of byFile) {
    const path = underRoot(target, file);
    let source = readFileSync(path, "utf8");
    for (const entry of entries) {
      source = applyRegion(
        source,
        entry.anchor,
        entry.body,
        entry.imports.map((raw) => {
          const spec = JSON.parse(raw) as {
            from: string;
            named: string[] | null;
            default?: string;
            sideEffect?: boolean;
            typeOnly?: boolean;
          };
          return { ...spec, named: spec.named ?? undefined };
        }),
      );
    }
    writeFileSync(path, source, "utf8");
  }

  progress("Writing generated sources");
  for (const file of generated) {
    const to = underRoot(target, file.to);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, file.contents, {
      encoding: "utf8",
      mode: file.secret ? 0o600 : 0o666,
    });
  }

  progress("Writing package.json");
  writeFileSync(
    join(target, "package.json"),
    `${JSON.stringify(
      {
        name: plan.projectName,
        version: "0.1.0",
        private: true,
        packageManager: plan.packageJson.packageManager,
        scripts: plan.packageJson.scripts,
        engines: options.engines,
        dependencies: plan.packageJson.dependencies,
        devDependencies: plan.packageJson.devDependencies,
        overrides:
          Object.keys(plan.packageJson.overrides).length > 0
            ? plan.packageJson.overrides
            : undefined,
      },
      (_key, value) => (value === undefined ? undefined : value),
      2,
    )}\n`,
    "utf8",
  );

  progress("Writing environment files");
  const secrets = mintSecrets(plan.env);
  writeFileSync(
    join(target, ".env.example"),
    renderEnvExample(plan.env),
    "utf8",
  );
  writeFileSync(join(target, ".env.local"), renderEnvLocal(plan.env, secrets), {
    encoding: "utf8",
    mode: 0o600,
  });

  progress("Writing SETUP.md");
  writeFileSync(
    join(target, "SETUP.md"),
    renderSetupDoc(plan, options.catalog),
    "utf8",
  );

  writeFileSync(
    join(target, ".ai-startup.json"),
    `${JSON.stringify(
      {
        version: 1,
        generator: "ai-startup",
        cliVersion: VERSION,
        mode: plan.mode,
        projectName: plan.projectName,
        projectTitle: plan.projectTitle,
        connectName: plan.connectName,
        packageManager: plan.packageManager,
        features: plan.features,
        connections: plan.connections,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  return {
    destination: target,
    fileCount: plannedFileCount(plan),
    generatedSecrets: [...secrets.keys()].sort(),
    envLocalPath: join(target, ".env.local"),
  };
}

/* -------------------------------------------------------------------------- */

function mintSecrets(env: EnvVar[]): Map<string, string> {
  const secrets = new Map<string, string>();
  for (const variable of env) {
    if (variable.source !== "generated") continue;
    if (variable.generate === "uuid") secrets.set(variable.key, randomUUID());
    else secrets.set(variable.key, randomBytes(32).toString("hex"));
  }
  return secrets;
}

function commentBlock(text: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? "#" : `# ${line}`))
    .join("\n");
}

export function renderEnvExample(env: EnvVar[], withHeader = true): string {
  const lines = withHeader
    ? [
        "# Copy to .env.local and fill in. Never commit real values.",
        "# `ai-startup setup` can fetch most of these from Vercel for you.",
        "",
      ]
    : [];
  for (const variable of env) {
    lines.push(
      commentBlock(`${variable.description} (${sourceLabel(variable)})`),
    );
    const value =
      variable.source === "generated" ? "" : (variable.example ?? "");
    lines.push(`${variable.required ? "" : "# "}${variable.key}=${value}`);
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

function renderEnvLocal(env: EnvVar[], secrets: Map<string, string>): string {
  const lines = [
    "# Generated by ai-startup. Ignored by git; never commit or upload it.",
    "# Values marked TODO still need real credentials.",
    "",
  ];
  for (const variable of env) {
    const minted = secrets.get(variable.key);
    if (minted !== undefined) {
      lines.push(commentBlock(variable.description));
      lines.push(`${variable.key}=${minted}`);
    } else if (variable.required && !providerSupplied(variable)) {
      lines.push(
        commentBlock(`${variable.description} (${sourceLabel(variable)})`),
      );
      lines.push(`${variable.key}=${variable.example ?? ""}`);
    } else if (variable.required) {
      // A provider's placeholder would look configured to anything that checks
      // (setup's schema push, for one) and fail only when used. `ai-startup
      // setup` pulls the real value from Vercel.
      lines.push(
        commentBlock(
          `TODO: ${variable.description} (${sourceLabel(variable)})`,
        ),
      );
      lines.push(`# ${variable.key}=${variable.example ?? ""}`);
    } else {
      lines.push(
        commentBlock(`${variable.description} (${sourceLabel(variable)})`),
      );
      lines.push(`# ${variable.key}=${variable.example ?? ""}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

function providerSupplied(variable: EnvVar): boolean {
  return variable.source === "neon" || variable.source === "vercel";
}

function sourceLabel(variable: EnvVar): string {
  switch (variable.source) {
    case "generated":
      return "generated locally";
    case "neon":
      return "from your Neon database";
    case "vercel":
      return "pulled from Vercel";
    case "optional":
      return "optional";
    default:
      return "you supply this";
  }
}

/* -------------------------------------------------------------------------- */

export function renderSetupDoc(plan: Plan, catalog: Catalog): string {
  const sections: string[] = [
    `# Setup — ${markdownText(plan.projectTitle)}`,
    "",
    "Using a coding agent? Ask it to finish setup. It runs all commands and opens browser approvals for you. For a manual walkthrough:",
    "",
    "```sh",
    `npx ai-startup@${VERSION} setup`,
    "```",
    "",
    "Run `npx ai-startup add` here to add pages, features, integrations or Eve extensions.",
    plan.features.includes("internal")
      ? "Preview a private page with `npx ai-startup add page dashboard/reports --json`."
      : "Coding agents can preview additions with `npx ai-startup add --features blog --json`.",
    "",
    "## What was generated",
    "",
    ...plan.features.map((id) => {
      const feature = catalog.features.find((entry) => entry.id === id);
      return `- **${feature?.label ?? id}** — ${feature?.description ?? ""}`;
    }),
    "",
  ];

  sections.push(
    "## Personal schedules",
    "",
    "Ask the assistant to run a task once or on a recurring schedule and approve",
    "the preview. Manage it at `/dashboard/schedules`. Each run starts a new chat.",
    "Vercel Schedules and Queues deliver runs automatically on Vercel. Plain",
    "`eve dev` keeps schedules in memory until restart. Use **Run now** to test.",
    "",
  );

  if (plan.connections.length > 0) {
    const connectionFor = (id: string) => {
      const connection = catalog.connections[id];
      if (!connection) throw new ResolveError(`Unknown connection "${id}".`);
      return connection;
    };
    sections.push(
      "## Integrations",
      "",
      "Each selected integration is a catalog entry in `lib/integrations.ts`",
      "that names its Vercel Connect connector UID. The assistant only sees the",
      "services a user has connected on the integrations page, and nothing is",
      "connectable until the matching connector exists *and is attached to this",
      "project*. `connect create` registers it with the team; `connect attach`",
      "is the separate step that lets this project use it.",
      "",
      "```sh",
      formatCommand("vercel", ["link", "--project", plan.projectName]),
      ...plan.connections.flatMap((id) => {
        const connection = connectionFor(id);
        const argv = connectorArgv(connection, plan.connectName, {
          // Matches the placeholder the walkthrough offers, so the documented
          // command is the one a user who accepts that default would run.
          dataFile: connection.byoOAuth ? `../${id}-oauth.json` : undefined,
        });
        return [
          formatCommand("vercel", argv),
          formatCommand("vercel", [
            "connect",
            "attach",
            `${id}/${plan.connectName}`,
            "--yes",
          ]),
        ];
      }),
      "```",
      "",
      "Copy the UID the CLI prints rather than assuming its shape, and make sure",
      "it matches the `connector` value written into `lib/integrations.ts`. If",
      "`create` reports the connector already exists, run only the `attach` line.",
      "",
    );
    const byo = plan.connections.filter(
      (id) => catalog.connections[id]?.byoOAuth,
    );
    if (byo.length > 0) {
      sections.push(
        "These connectors are customer-managed: register the OAuth client",
        `yourself, add \`${CONNECT_REDIRECT_URI}\` as an allowed redirect URL,`,
        "and pass `clientId`/`clientSecret` through `--data @<file>`.",
        "",
        ...byo.map((id) => {
          const connection = connectionFor(id);
          return `- **${connection.name}** — ${connection.oauthDocsUrl ?? "see the provider's developer console"}`;
        }),
        "",
      );
    }
  }

  if (plan.features.includes("billing")) {
    sections.push(
      "## Stripe",
      "",
      "`vercel install stripe` stores `STRIPE_SECRET_KEY` on the project. The app",
      "resolves each paid tier's price by lookup key, so the products and prices",
      "below have to exist on the Stripe account the key belongs to. The Stripe CLI",
      "reads the key from `STRIPE_API_KEY`; export it from `.env.local` rather than",
      "passing it in argv.",
      "",
      "```sh",
      ...paidTiers.flatMap((tier) => [
        `# ${tier.name}: skip if the lookup query already returns a price`,
        formatCommand("stripe", priceLookupArgv(tier)),
        formatCommand("stripe", productCreateArgv(tier)),
        formatCommand("stripe", priceCreateArgv(tier, "<product-id>")),
      ]),
      "```",
      "",
      `Subscription events arrive at \`${WEBHOOK_PATH}\`. Locally, keep`,
      `\`${formatCommand("stripe", listenForwardArgv())}\` running and put its`,
      "signing secret in `.env.local` as `STRIPE_WEBHOOK_SECRET`. For the deployed",
      "app, register one endpoint and store the secret it returns:",
      "",
      "```sh",
      formatCommand(
        "stripe",
        webhookEndpointArgv(`https://<your-app>${WEBHOOK_PATH}`),
      ),
      "vercel env add STRIPE_WEBHOOK_SECRET --environment production --sensitive",
      "vercel env add STRIPE_WEBHOOK_SECRET --environment preview --sensitive",
      "```",
      "",
    );
  }

  // Each feature's own operating notes, in plan order so the document stays
  // byte-stable. Features without notes contribute nothing.
  const noted = plan.features.flatMap((id) => {
    const feature = catalog.features.find((entry) => entry.id === id);
    const notes = feature?.setupNotes
      ?.trim()
      .replace(
        "pnpm run workspace:owner",
        `${plan.packageManager} run workspace:owner`,
      );
    return feature && notes ? [{ label: feature.label, notes }] : [];
  });
  if (noted.length > 0) {
    sections.push("## Feature notes", "");
    for (const { label, notes } of noted) {
      sections.push(`### ${label}`, "", notes, "");
    }
  }

  sections.push("## Environment", "");
  for (const variable of plan.env) {
    sections.push(
      `- \`${variable.key}\`${variable.required ? "" : " *(optional)*"} — ${variable.description}`,
    );
  }
  sections.push("", "## Setup order", "");
  for (const step of plan.setup) {
    const argv = step.argv
      ? `\n\n  \`\`\`sh\n  vercel ${substitute(step.argv.join(" "), plan, "SETUP.md")}\n  \`\`\`\n`
      : "";
    sections.push(`1. **${step.title}** — ${step.detail ?? ""}${argv}`);
  }
  sections.push("", ...plan.checklist.map((item) => `- [ ] ${item}`), "");
  return `${sections.join("\n").trimEnd()}\n`;
}
