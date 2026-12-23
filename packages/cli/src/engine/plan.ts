// The plan is the whole contract between "what the user picked" and "what gets
// written". It is pure, JSON-serializable and byte-stable for a given input,
// which is what makes `--dry-run`, the confirmation screen and the snapshot
// tests the same artifact instead of three approximations.

import type {
  Anchor,
  Connection,
  EnvVar,
  Feature,
  SetupStep,
} from "@ai-startup/feature-kit";
import { ResolveError } from "@ai-startup/feature-kit";
import { paidTiers } from "../catalog/billing.ts";
import type { TemplateInventory } from "./catalog.ts";
import { type AnchorContribution, renderAnchor } from "./inject.ts";
import { pageTemplate } from "./pages.ts";
import { assertSafeRelative, collisionKey } from "./paths.ts";
import type { ResolvedSet } from "./resolve.ts";

export const PACKAGE_MANAGERS = ["pnpm", "npm", "yarn", "bun"] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** How each package manager runs a package.json script. */
const RUN_SCRIPT: Record<PackageManager, string> = {
  pnpm: "pnpm",
  npm: "npm run",
  yarn: "yarn",
  bun: "bun run",
};

export const TOKENS = {
  projectName: "__AI_STARTUP_PROJECT_NAME__",
  projectTitle: "__AI_STARTUP_PROJECT_TITLE__",
  connectName: "__AI_STARTUP_CONNECT_NAME__",
} as const;

/** Extensions that get token substitution. Binary assets are copied verbatim. */
const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".css",
  ".html",
  ".txt",
  ".yaml",
  ".yml",
  ".example",
  ".gitignore",
  ".vercelignore",
]);

export function isTextTemplate(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  return TEXT_EXTENSIONS.has(path.slice(dot));
}

/** `dot-gitignore` ships in the tarball; `.gitignore` would not survive npm. */
export function destinationFor(templatePath: string): string {
  const mapped = templatePath
    .split("/")
    .map((segment) =>
      segment.startsWith("dot-") ? `.${segment.slice(4)}` : segment,
    )
    .join("/");
  return assertSafeRelative(mapped);
}

export interface PlannedFile {
  from: string;
  to: string;
  /** `base` or a feature id. */
  owner: string;
  text: boolean;
}

export interface GeneratedFile {
  to: string;
  contents: string;
  /** Written with 0600 and never echoed. */
  secret?: boolean;
}

export interface PlannedSetupStep extends SetupStep {
  feature: string;
}

// Installation order is independent of template dependency order. Expand
// repeated actions here so documentation and the walkthrough use the same IDs.
const stepOrder = [
  "preflight",
  "vercel-link",
  "neon",
  "stripe-install",
  "env-pull",
  "db-push",
  "gateway-models",
  "stripe-catalog",
  "stripe-webhook",
  "connect",
  "env-upload",
  "deploy",
];

export function setupPlan(
  features: Feature[],
  ids: string[],
  catalog: Record<string, Connection>,
): PlannedSetupStep[] {
  const steps = features.flatMap((feature) =>
    (feature.setup ?? []).map((step) => ({ ...step, feature: feature.id })),
  );
  const position = (id: string) => {
    const i = stepOrder.indexOf(id);
    return i < 0 ? stepOrder.length : i;
  };
  return steps
    .sort((a, b) => position(a.id) - position(b.id))
    .flatMap((step) => {
      switch (step.id) {
        case "connect":
          return [...ids].sort().flatMap((id) => {
            const service = catalog[id];
            const name = service?.name ?? id;
            return [
              {
                ...step,
                id: `connect:${id}`,
                title: `Create ${name} connector`,
                interactive: service?.byoOAuth === true,
              },
              {
                ...step,
                id: `attach:${id}`,
                title: `Attach ${name} connector`,
                detail: "Verify that this project can use the connector.",
              },
            ];
          });
        case "stripe-catalog":
          return paidTiers.map((tier) => ({
            ...step,
            id: `${step.id}:${tier.id}`,
            title: `${tier.name} price`,
          }));
        case "stripe-webhook":
          return [
            {
              ...step,
              id: `${step.id}:local`,
              title: "Local webhook secret",
              detail: "Store the local listener secret in .env.local.",
            },
            ...(features.some((f) => f.id === "deploy")
              ? [
                  {
                    ...step,
                    id: `${step.id}:hosted`,
                    title: "Hosted webhook endpoint",
                    detail:
                      "Register the production endpoint and store its secret on Vercel.",
                  },
                ]
              : []),
          ];
        default:
          return [step];
      }
    });
}

export interface Plan {
  version: 1;
  mode?: "internal" | "subscription";
  projectName: string;
  projectTitle: string;
  connectName: string;
  packageManager: PackageManager;
  features: string[];
  addedByDependency: string[];
  connections: string[];
  files: PlannedFile[];
  generated: GeneratedFile[];
  packageJson: {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    overrides: Record<string, string | Record<string, string>>;
    scripts: Record<string, string>;
    /** `<manager>@<version>`, so a host installs with the release that wrote the lockfile. */
    packageManager?: string;
  };
  env: EnvVar[];
  anchors: Array<{
    anchor: Anchor;
    file: string;
    features: string[];
    body: string;
    imports: string[];
  }>;
  setup: PlannedSetupStep[];
  checklist: string[];
}

/** Which base file owns each anchor. Used to route rendered bodies. */
export const ANCHOR_FILES: Record<Anchor, string> = {
  providers: "app/layout.tsx",
  "app-scripts": "app/layout.tsx",
  nav: "components/nav.tsx",
  "sidebar-nav": "components/app-sidebar.tsx",
  "env-schema": "lib/env.ts",
  middleware: "proxy.ts",
  "next-config": "next.config.ts",
  "schema-exports": "lib/db/schema/index.ts",
  "instrumentation-client": "instrumentation-client.ts",
  "bot-protection": "app/api/auth/[...all]/route.ts",
  "landing-sections": "app/(marketing)/page.tsx",
  "dashboard-gate": "app/dashboard/layout.tsx",
  "agent-admission": "agent/channels/eve.ts",
  "agent-message-admission": "agent/channels/eve.ts",
  "schedule-admission": "agent/schedules/tasks.ts",
  "agent-model": "agent/agent.ts",
  "db-tables": "drizzle.config.ts",
};

export interface PlanOptions {
  pages?: string[];
  projectName: string;
  projectTitle: string;
  connectName: string;
  packageManager: PackageManager;
  /** The installed release, when it could be read. Unset leaves `packageManager` out. */
  packageManagerVersion?: string;
  connections: string[];
  base: TemplateInventory;
  featureTemplates: Map<string, TemplateInventory>;
  connectionCatalog: Record<string, Connection>;
  /** Base package.json fields the generator owns. */
  basePackageJson: {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    scripts: Record<string, string>;
  };
  /** Anchor regions as they appear in the base template. */
  anchorBodies: Partial<Record<Anchor, { body: string; indent: string }>>;
}

export function plan(resolved: ResolvedSet, options: PlanOptions): Plan {
  const files: PlannedFile[] = [];
  const owners = new Map<string, string>();

  const claim = (to: string, owner: string) => {
    const key = collisionKey(to);
    const existing = owners.get(key);
    if (existing) {
      throw new ResolveError(`"${existing}" and "${owner}" both write ${to}.`, [
        existing,
        owner,
      ]);
    }
    owners.set(key, owner);
  };

  // The workspace supplies its own entry point, auth and sidebar.
  const workspace = resolved.order.includes("internal")
    ? new Set(options.featureTemplates.get("internal")?.files)
    : undefined;
  for (const from of options.base.files) {
    if (
      workspace &&
      (workspace.has(from) ||
        from.startsWith("app/(marketing)/") ||
        from === "components/nav.tsx" ||
        from === "components/marketing-footer.tsx")
    )
      continue;
    const to = destinationFor(from);
    claim(to, "base");
    files.push({ from, to, owner: "base", text: isTextTemplate(from) });
  }
  for (const feature of resolved.features) {
    const template = options.featureTemplates.get(feature.id);
    if (!template) continue;
    for (const from of template.files) {
      const to = destinationFor(from);
      claim(to, feature.id);
      files.push({ from, to, owner: feature.id, text: isTextTemplate(from) });
    }
  }
  files.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));

  // package.json
  const dependencies = { ...options.basePackageJson.dependencies };
  const devDependencies = { ...options.basePackageJson.devDependencies };
  const overrides: Record<string, string | Record<string, string>> = {};
  const scripts = { ...options.basePackageJson.scripts };
  for (const feature of resolved.features) {
    Object.assign(dependencies, feature.dependencies ?? {});
    Object.assign(devDependencies, feature.devDependencies ?? {});
    Object.assign(overrides, feature.overrides ?? {});
    Object.assign(scripts, feature.scripts ?? {});
  }
  // Templates come from the pnpm reference app, so a script or build command
  // that runs another script reads `pnpm <script>`. The other managers spell
  // that differently, and pnpm may not be installed at all.
  const run = RUN_SCRIPT[options.packageManager];
  const withRunner = (text: string) =>
    text.replace(/\bpnpm ([\w:-]+)/g, (match, name: string) =>
      Object.hasOwn(scripts, name) ? `${run} ${name}` : match,
    );
  for (const [name, body] of Object.entries(scripts)) {
    scripts[name] = withRunner(body);
  }

  // Environment, de-duplicated by key. `resolve` already proved the
  // definitions agree, so first writer wins deterministically.
  const envByKey = new Map<string, EnvVar>();
  for (const feature of resolved.features) {
    for (const variable of feature.env ?? []) {
      if (!envByKey.has(variable.key)) envByKey.set(variable.key, variable);
    }
  }
  const env = [...envByKey.values()].sort((a, b) => (a.key < b.key ? -1 : 1));

  // Anchors
  const contributions = new Map<Anchor, AnchorContribution[]>();
  for (const feature of resolved.features) {
    for (const injection of feature.injections ?? []) {
      const list = contributions.get(injection.anchor) ?? [];
      list.push({ ...injection, feature: feature.id });
      contributions.set(injection.anchor, list);
    }
  }
  const pages = (options.pages ?? []).map(pageTemplate);
  for (const { link, file } of pages) {
    claim(file.to, link.feature);
    contributions.set(link.anchor, [
      ...(contributions.get(link.anchor) ?? []),
      link,
    ]);
  }
  const anchors: Plan["anchors"] = [];
  for (const anchor of [...contributions.keys()].sort()) {
    const entries = contributions.get(anchor) ?? [];
    const region = options.anchorBodies[anchor];
    if (region === undefined) {
      throw new ResolveError(
        `Anchor "${anchor}" is not present in the base template but ${entries
          .map((entry) => entry.feature)
          .join(", ")} injects into it.`,
      );
    }
    const rendered = renderAnchor(anchor, entries, region.body, region.indent);
    anchors.push({
      anchor,
      file: ANCHOR_FILES[anchor],
      features: rendered.features,
      body: withRunner(rendered.body),
      imports: rendered.imports.map((spec) =>
        JSON.stringify({ ...spec, named: spec.named ?? null }),
      ),
    });
  }

  const setup = setupPlan(
    resolved.features,
    options.connections,
    options.connectionCatalog,
  );

  const generated = generateFiles(resolved.features, options, env);
  generated.push(...pages.map((page) => page.file));

  return {
    version: 1,
    mode: workspace
      ? "internal"
      : resolved.order.includes("billing")
        ? "subscription"
        : undefined,
    projectName: options.projectName,
    projectTitle: options.projectTitle,
    connectName: options.connectName,
    packageManager: options.packageManager,
    features: resolved.order,
    addedByDependency: resolved.addedByDependency,
    connections: [...options.connections].sort(),
    files,
    generated,
    packageJson: {
      dependencies: sortRecord(dependencies),
      devDependencies: sortRecord(devDependencies),
      overrides: sortRecord(overrides),
      scripts: sortRecord(scripts),
      packageManager: options.packageManagerVersion
        ? `${options.packageManager}@${options.packageManagerVersion}`
        : undefined,
    },
    env,
    anchors,
    setup,
    checklist: buildChecklist(resolved.features, options, env),
  };
}

function sortRecord<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/* -------------------------------------------------------------------------- */
/* Generated sources                                                          */

function generateFiles(
  _features: Feature[],
  options: PlanOptions,
  _env: EnvVar[],
): GeneratedFile[] {
  const generated: GeneratedFile[] = [];
  const ids = [...options.connections].sort();

  if (options.packageManager === "pnpm") {
    generated.push({ to: "pnpm-workspace.yaml", contents: PNPM_WORKSPACE });
  }

  generated.push({
    to: "lib/integrations.ts",
    contents: renderIntegrationsCatalog(ids, options),
  });
  return generated.sort((a, b) => (a.to < b.to ? -1 : 1));
}

// pnpm treats an unreviewed dependency build script as an install failure, so
// the allowlist has to ship with the project or the very first `pnpm install`
// exits non-zero. Both entries compile native or platform-specific binaries
// that the toolchain cannot run without.
export const LEGACY_PNPM_WORKSPACE = `# pnpm refuses to run a dependency's build script until it is named here, and
# without these two the first install fails with ERR_PNPM_IGNORED_BUILDS.
allowBuilds:
  esbuild: true
  unrs-resolver: true
`;

// Match the workspace. These optional just-bash compression codecs would
// otherwise run native install scripts that the starter doesn't require.
export const PNPM_WORKSPACE = `${LEGACY_PNPM_WORKSPACE}
ignoredOptionalDependencies:
  - "@mongodb-js/zstd"
  - "node-liblzma"
`;

function quote(value: string): string {
  return JSON.stringify(value);
}

export function renderIntegrationsCatalog(
  ids: string[],
  options: Pick<PlanOptions, "connectionCatalog" | "connectName">,
): string {
  const header = `// The catalog the integrations page renders: every third-party account a user
// can let the assistant work in, connected or not. It is the single source for
// each service's id, name, description, MCP URL, and connector. The agent side
// is one dynamic resolver at \`agent/connections/integrations.ts\` that reads
// this catalog on every turn and registers only the services the signed-in
// user has connected, so adding an integration means adding an entry here.
//
// \`connector\` is a Vercel Connect connector UID, not a secret. Create each one
// from this directory so Connect attaches it to the project, and copy the UID
// the CLI prints rather than assuming the shape.

export interface Integration {
  /** Titles the row on the integrations page. */
  name: string;
  description: string;
  /** MCP server URL the assistant connects to. */
  url: string;
  /** Vercel Connect connector UID. Public, not a secret. */
  connector: string;
}
`;

  // An empty catalog is annotated rather than \`as const\`, because otherwise
  // its key type is \`never\` and every read of it fails to compile even where
  // the surrounding branch is unreachable.
  if (ids.length === 0) {
    return `${header}
export const integrations: Record<string, Integration> = {};

export type IntegrationId = keyof typeof integrations;

export const integrationIds = Object.keys(integrations) as IntegrationId[];

// Narrow an id that arrived from a form submission before it selects a
// connector. \`hasOwn\` keeps inherited keys such as \`__proto__\` out.
export function isIntegrationId(value: unknown): value is IntegrationId {
  return typeof value === "string" && Object.hasOwn(integrations, value);
}
`;
  }

  const entries = ids
    .map((id) => {
      const connection = options.connectionCatalog[id];
      if (!connection) throw new ResolveError(`Unknown connection "${id}".`);
      const note = connection.urlNote
        ? `${connection.urlNote
            .split("\n")
            .map((line) => `    // ${line}`)
            .join("\n")}\n`
        : "";
      return `  ${id}: {
    name: ${quote(connection.name)},
    description:
      ${quote(connection.description)},
${note}    url: ${quote(connection.mcpUrl)},
    connector: ${quote(`${id}/${options.connectName}`)},
  },`;
    })
    .join("\n");

  return `${header}
export const integrations = {
${entries}
} as const satisfies Record<string, Integration>;

export type IntegrationId = keyof typeof integrations;

export const integrationIds = Object.keys(integrations) as IntegrationId[];

// Narrow an id that arrived from a form submission before it selects a
// connector. \`hasOwn\` keeps inherited keys such as \`__proto__\` out.
export function isIntegrationId(value: unknown): value is IntegrationId {
  return typeof value === "string" && Object.hasOwn(integrations, value);
}
`;
}

/* -------------------------------------------------------------------------- */

function buildChecklist(
  features: Feature[],
  options: PlanOptions,
  env: EnvVar[],
): string[] {
  const items: string[] = [];
  const required = env.filter((variable) => variable.required);
  if (required.length > 0) {
    items.push(
      `Set ${required.map((variable) => variable.key).join(", ")} in .env.local.`,
    );
  }
  items.push("Apply the database schema to a development database (db:push).");
  if (options.connections.length > 0) {
    items.push(
      `Create ${options.connections.length} Vercel Connect connector(s) so the integrations page can authorize them.`,
    );
  }
  for (const feature of features) {
    for (const step of feature.setup ?? []) {
      if (step.kind === "manual") items.push(step.title);
    }
  }
  return items;
}
