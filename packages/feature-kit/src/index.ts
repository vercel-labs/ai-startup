// The contract every feature manifest is written against. The CLI bundles this
// package into its single dist file, so nothing here may touch the filesystem,
// the network, or the clock: manifests are data, and the planner has to be able
// to serialize them into a byte-stable plan.

/**
 * Named mutation points in the base template. A feature never edits a base file
 * directly; it declares an injection against one of these and the planner
 * renders every contributor in a deterministic order.
 */
export type Anchor =
  | "providers"
  | "app-scripts"
  | "nav"
  | "sidebar-nav"
  | "env-schema"
  | "middleware"
  | "next-config"
  | "schema-exports"
  | "instrumentation-client"
  | "bot-protection"
  | "landing-sections"
  | "dashboard-gate"
  | "agent-admission"
  | "agent-message-admission"
  | "schedule-admission"
  | "agent-model"
  | "db-tables";

export const ANCHORS: readonly Anchor[] = [
  "agent-admission",
  "agent-message-admission",
  "agent-model",
  "app-scripts",
  "bot-protection",
  "dashboard-gate",
  "db-tables",
  "env-schema",
  "instrumentation-client",
  "landing-sections",
  "middleware",
  "nav",
  "next-config",
  "providers",
  "schedule-admission",
  "schema-exports",
  "sidebar-nav",
];

export type FeatureGroup =
  | "core"
  | "content"
  | "connection"
  | "agent"
  | "insight"
  | "security"
  | "billing";

export interface ImportSpec {
  /** Module specifier, e.g. `@/components/auth-provider`. */
  from: string;
  named?: string[];
  default?: string;
  /** Import for side effects only; `named`/`default` must be absent. */
  sideEffect?: boolean;
  /** Emit `import type` instead of a value import. */
  typeOnly?: boolean;
}

export type InjectionKind = "append" | "wrap" | "compose" | "merge";

export interface Injection {
  anchor: Anchor;
  kind: InjectionKind;
  /** For `wrap`, `$children` marks where the wrapped content goes. */
  content: string;
  imports?: ImportSpec[];
  /** Lower sorts outermost (wrap) or earliest (compose/append). Default 50. */
  priority?: number;
}

/** Where a value comes from, which decides who is responsible for supplying it. */
export type EnvSource = "generated" | "neon" | "vercel" | "user" | "optional";

export interface EnvVar {
  key: string;
  source: EnvSource;
  required: boolean;
  /** Only meaningful for `source: "generated"`. */
  generate?: "secret32" | "uuid";
  /** Placeholder written to `.env.example`. Never a real value. */
  example?: string;
  description: string;
}

/**
 * A setup action the CLI can walk the user through. This is metadata: nothing
 * here runs without the user confirming the exact command first.
 */
export interface SetupStep {
  id: string;
  title: string;
  /** Which orchestrator handles it. `manual` only prints instructions. */
  kind:
    | "vercel-link"
    | "vercel-integration"
    | "vercel-connect"
    | "vercel-env-pull"
    | "vercel-env-add"
    | "db-push"
    | "gateway-check"
    | "vercel-deploy"
    | "stripe-catalog"
    | "stripe-webhook"
    | "manual";
  /** Argv appended to `vercel`, for `kind` values the runner executes. */
  argv?: string[];
  /** Prose shown before the step runs. */
  detail?: string;
  /** Needs a human to accept terms or pick a plan in a browser. */
  interactive?: boolean;
  /** Step may be skipped without breaking the generated app. */
  optional?: boolean;
}

export interface Feature {
  /** kebab-case; matches the template folder name when one exists. */
  id: string;
  label: string;
  group: FeatureGroup;
  /** One line, shown in the selector. */
  description: string;
  /** Always installed and never offered as a choice. */
  forced?: boolean;
  /** Pre-checked in the interactive selector. */
  recommended?: boolean;
  /** Not offered directly; another choice turns it on. */
  implied?: boolean;
  /** Feature ids pulled in transitively. */
  requires?: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  /**
   * npm `overrides`, for upstream peer ranges that are stale. npm refuses to
   * install through an unsatisfied peer; pnpm only warns. `"$name"` reuses the
   * spec this feature already declares for `name`.
   */
  overrides?: Record<string, string | Record<string, string>>;
  scripts?: Record<string, string>;
  env?: EnvVar[];
  setup?: SetupStep[];
  injections?: Injection[];
  /** Relative to the feature directory. Default `./template`. */
  templateDir?: string;
  /** Feature has no template files of its own. */
  noTemplate?: boolean;
  /** Markdown appended to the generated SETUP.md. */
  setupNotes?: string;
}

/** A third-party account the generated agent can act in, via Vercel Connect. */
export interface Connection {
  id: string;
  name: string;
  /** Shown in the selector, in `lib/integrations.ts`, and to the model. */
  description: string;
  /** MCP endpoint the generated `agent/connections/<id>.ts` talks to. */
  mcpUrl: string;
  /** Comment written above the URL when the endpoint choice needs explaining. */
  urlNote?: string;
  /**
   * `vercel connect create <id> --connection-method <method>`. Use `"none"`
   * for a curated connector that publishes no methods; passing the flag to one
   * of those is rejected outright rather than ignored.
   */
  method: "mcp" | "oauth" | "oauth-app" | "none";
  /** Connector needs a customer-managed OAuth client passed via `--data @file`. */
  byoOAuth?: boolean;
  /** Where to register that OAuth client. */
  oauthDocsUrl?: string;
  notes?: string;
}

export function defineFeature(feature: Feature): Feature {
  return feature;
}

export function defineConnection(connection: Connection): Connection {
  return connection;
}

/** Thrown by catalog validation and by the resolver. Always names ids. */
export class ResolveError extends Error {
  readonly ids: string[];
  constructor(message: string, ids: string[] = []) {
    super(message);
    this.name = "ResolveError";
    this.ids = ids;
  }
}
