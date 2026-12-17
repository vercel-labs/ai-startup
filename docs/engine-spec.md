# ai-startup — Engine Spec

Build contract for `packages/cli/src/engine` and `packages/feature-kit`.
The engine exists in `packages/cli/src/engine`; this document is the design contract
it follows. Scope here is composition, not prompts. The selection UI for
`npx ai-startup` uses the same plan as a flag-driven entry such as
`node dist/index.js create <destination> --features=a,b,c` (interface notation only).

The build order is core reference template → extraction →
feature-selection CLI → packed-tarball generation smoke. Generate a functional
marketing landing page, auth, dashboard, and lightweight EVE assistant, with small
optional integrations. No requirement to implement every platform SDK demo first.
Incremental `add` compares plans for the current and requested selections.

## Locked stack decisions

The template uses Next.js, React, TypeScript, Tailwind, and vendored shadcn UI.
These are the external data/auth/email concerns, not a literal npm dependency cap:

| Concern | Choice | Notes |
|---|---|---|
| Database | Neon + Drizzle | documented credentials/resource setup; no automatic provisioning |
| Auth | Better Auth | email/password, sessions in Neon — not a vendor integration |

Stripe subscriptions are an optional `billing` feature: Free/Pro/Team tiers, a
paywalled dashboard, per-step token metering, and Stripe CLI setup steps.
EVE includes AI SDK/Gateway and its internal Workflow-backed runtime. Sandbox is
an optional single-file extension with one small real example when selected;
Queues is an optional minimal producer/consumer. Standalone Workflow is optional
only for a concrete non-agent orchestration need, not duplicate EVE coverage.
Blob, Cron, Global Config (formerly Edge Config), Flags, telemetry, and related
integrations may be offered incrementally once implemented and verified. Installed
packages and placeholder wiring are not supported features. Selected integrations
must work after documented credentials/resource setup; no generic jobs, security,
or approval framework is part of this contract.

**No Redis.** Use the selected operation's actual storage/delivery needs. Queues is
not Workflow, Global Config is not a transactional store, `use cache` is not
inherently durable remote storage, and regional Firewall limits are not app quotas.
Retain app auth, origin, ownership, and admission protections; folder shuffling is
not simplification. App `lib/auth`, `lib/db`, `lib/env.ts`, `lib/agent`, and shadcn's
`hooks/use-mobile` stay; removed `agent/lib` and `agent/hooks` need not return.

### shadcn

All default shadcn components are **vendored into `templates/base/components/ui/`**
at build time. Features never run `npx shadcn add`.

Rationale: removes a network call from the generator, makes snapshot output
deterministic, and matches shadcn's copy-into-repo model. Unused components
tree-shake away. Ship `components.json` so users can still add from the
registry themselves afterward.

Consequence: features declare **no** UI dependencies. They import from
`@/components/ui/*` and assume it exists.

---

## Anchors

Exactly six mutation points in the base template. Any feature needing a
seventh is a signal the base template is wrong — fix the base, don't add an
anchor.

| Anchor | File | Kind |
|---|---|---|
| `providers` | `app/layout.tsx` | wrap |
| `nav` | `components/nav.tsx` | append |
| `env-schema` | `lib/env.ts` | append |
| `middleware` | `proxy.ts` | compose |
| `next-config` | `next.config.ts` | merge |
| `schema-exports` | `lib/db/schema/index.ts` | append |

### Schema note

Features do **not** inject table definitions. Each feature that needs tables
ships its own file (`lib/db/schema/auth.ts`) and appends a single re-export
line at `schema-exports`. This keeps the highest-churn surface in the
codebase down to one line per feature.

---

## `defineFeature` contract

`packages/feature-kit/src/index.ts`

```ts
export type Anchor =
  | 'providers'
  | 'nav'
  | 'env-schema'
  | 'middleware'
  | 'next-config'
  | 'schema-exports';

export type FeatureGroup =
  | 'foundation'
  | 'data'
  | 'auth'
  | 'ai'
  | 'agents'
  | 'async'
  | 'storage'
  | 'config'
  | 'insight'
  | 'security'
  | 'network'
  | 'comms';

export interface ImportSpec {
  from: string;
  named?: string[];
  default?: string;
  sideEffect?: boolean;
}

export interface Injection {
  anchor: Anchor;
  kind: 'append' | 'wrap' | 'compose' | 'merge';
  /** For kind: 'wrap', use $children as the placeholder. */
  content: string;
  imports?: ImportSpec[];
  /** Lower = outermost (wrap) or earliest (compose). Default 50. */
  priority?: number;
}

export interface EnvVar {
  key: string;
  source: 'vercel-oidc' | 'neon' | 'user' | 'generated';
  required: boolean;
  /** Only for source: 'generated'. */
  generate?: 'secret32' | 'uuid';
  example?: string;
  description: string;
}

export interface VercelStep {
  kind: 'integration' | 'blob' | 'queue' | 'edge-config' | 'cron' | 'firewall';
  /** Suggested setup argv, e.g. ['install', 'neon']; never automatic permission. */
  argv?: string[];
  /** Integration slug for reviewed, vendored setup guidance; no live plan fetch. */
  guideSlug?: string;
  /** Human prerequisite (ToS acceptance, billing plan), not consent to execute. */
  interactive?: boolean;
}

export interface Smoke {
  /** Route that must return expectStatus after build. */
  route?: string;
  expectStatus?: number;
  /** Feature has no runtime surface; typecheck is the whole test. */
  typecheckOnly?: boolean;
}

export interface Feature {
  id: string;                 // kebab-case, matches folder name
  label: string;              // shown in TUI
  group: FeatureGroup;
  description: string;        // one line, shown in TUI
  forced?: boolean;           // always installed, not offered
  requires?: string[];        // feature ids, pulled in transitively
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string | Record<string, string>>; // stale upstream peers
  scripts?: Record<string, string>;
  env?: EnvVar[];
  vercel?: VercelStep[];
  injections?: Injection[];
  templateDir?: string;       // default './template'
  smoke?: Smoke;
  setupNotes?: string;        // markdown, appended to SETUP.md
}

export function defineFeature(f: Feature): Feature {
  return f;
}
```

Validate every manifest with a Zod schema at catalog load. Fail fast, loudly,
with the feature id in the message. Load and validate template inventories there;
filesystem inspection does not belong in the pure resolver/planner. Ship only
reviewed bundled manifests/templates in v1, not downloaded executable manifests.

Before extraction, reconcile the existing representation with the core reference:
ordered Next config wrappers at `next-config` are not object-literal deep merges;
shared platform config needs explicit ownership/conflict rules, not overwrites.
Use syntax-appropriate sentinels for TS/JSX. Document these bounded representation
changes before implementing them; do not add hidden anchors or a generic framework.
`Smoke` describes liveness only, not provider delivery/durability or authorization
proof. Keep feature-owned behavior tests and setup notes alongside each selection.

---

## Worked example — the hardest feature

`better-auth` illustrates five of six anchors. Start with this core dependency
closure; it does not prove all other combinations. This is a future manifest
example, not extracted or executable reference code. Reconcile paths, package
versions, and session-route assertions with the proven reference before extraction.

```ts
// templates/features/better-auth/feature.ts
import { defineFeature } from '@ai-startup/feature-kit';

export default defineFeature({
  id: 'better-auth',
  label: 'Authentication',
  group: 'auth',
  description: 'Email/password auth with sessions in your Neon database.',
  requires: ['neon-drizzle'],

  dependencies: {
    'better-auth': '^1.0.0',
  },

  env: [
    {
      key: 'BETTER_AUTH_SECRET',
      source: 'generated',
      generate: 'secret32',
      required: true,
      description: 'Signing secret for session cookies.',
    },
    {
      key: 'BETTER_AUTH_URL',
      source: 'user',
      required: true,
      example: 'http://localhost:3000',
      description: 'Base URL of the app. Set to the production domain on Vercel.',
    },
  ],

  injections: [
    {
      anchor: 'providers',
      kind: 'wrap',
      priority: 10, // outermost — everything else may read the session
      content: '<AuthProvider>$children</AuthProvider>',
      imports: [{ from: '@/components/auth-provider', named: ['AuthProvider'] }],
    },
    {
      anchor: 'nav',
      kind: 'append',
      content: '<UserMenu />',
      imports: [{ from: '@/components/user-menu', named: ['UserMenu'] }],
    },
    {
      anchor: 'middleware',
      kind: 'compose',
      priority: 20,
      content: 'authMiddleware',
      imports: [{ from: '@/lib/auth/middleware', named: ['authMiddleware'] }],
    },
    {
      anchor: 'env-schema',
      kind: 'append',
      content: 'BETTER_AUTH_SECRET: z.string().min(32),\nBETTER_AUTH_URL: z.string().url(),',
    },
    {
      anchor: 'schema-exports',
      kind: 'append',
      content: "export * from './auth';",
    },
  ],

  smoke: { route: '/api/auth/session', expectStatus: 200 },

  setupNotes: `
Configure database credentials and the auth secret/origin before first sign-in.
Apply the template's reviewed versioned migrations; baseline existing databases
explicitly. Use \`pnpm db:push\` only for a reviewed disposable development target.
OAuth and email verification/reset delivery are not included in this example.
`,
});
```

---

## Resolver

`engine/resolve.ts` — pure function, no I/O, no writes.

```ts
resolve(catalog: Feature[], selected: string[]): ResolvedSet
```

Steps, in order. Every failure is a thrown `ResolveError` naming the feature ids
involved — never a warning, never a silent fix.

1. **Validate catalog and selection.** Consume the validated catalog/inventory.
   Reject duplicate/invalid ids, unknown selections/anchors, and missing dependencies.
   Catalog loading rejects folder/id mismatches and missing template directories
   (including the default `./template`).
2. **Seed.** Union of `selected` and every feature with `forced: true`.
3. **Transitive closure.** Walk `requires` to a fixpoint.
4. **Cycle detection.** DFS with white/grey/black marking. On a grey hit,
   throw with the full cycle path.
5. **Topological sort.** Dependencies before dependents. Break ties
   **alphabetically by id** — determinism is non-negotiable, it's what makes
   snapshots meaningful.
6. **File collision check.** Build `Map<destPath, featureId>` across all
   template trees. Two features claiming one path is a hard error at plan
   time. No last-write-wins.
7. **Env collision check.** Same `key` from two features must have a
   structurally identical `EnvVar`. Otherwise error.
8. **Dependency conflict check.** Same package with non-intersecting semver
   ranges → error listing both features and both ranges.

Output:

```ts
interface ResolvedSet {
  order: string[];              // topo-sorted feature ids
  features: Feature[];          // same order
  addedByDependency: string[];  // pulled in, not selected — surface in TUI
}
```

---

## Plan

`engine/plan.ts` — `plan(resolved, opts): Plan`. Still zero writes.

```ts
interface Plan {
  version: 1;
  projectName: string;
  features: string[];
  files: Array<{ from: string; to: string; feature: string }>;
  packageJson: {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    overrides: Record<string, string | Record<string, string>>;
    scripts: Record<string, string>;
  };
  env: EnvVar[];
  /** Pre-rendered, one entry per anchor that has content. */
  injections: Array<{ anchor: Anchor; rendered: string; imports: ImportSpec[] }>;
  vercelSteps: Array<VercelStep & { feature: string }>;
  checklist: string[];
}
```

**`Plan` must be JSON-serializable and byte-stable for a given feature set.**
This single property gives you `--dry-run`, the TUI confirmation screen, and
your entire snapshot test suite for free. Do not let anything
non-deterministic (timestamps, absolute paths, `Math.random`, `Object.keys`
on an unsorted map) into it. Generated secrets are computed in the executor,
not the plan.

### Injection rendering

Per anchor:

1. Collect that anchor's injections, sort by `(priority, featureId)`.
2. `append` — join with newlines in order.
3. `wrap` — fold right to left, so the lowest `priority` ends up outermost.
4. `compose` — emit an ordered array literal for the middleware chain.
5. `merge` — deep-merge object literals; conflicting scalar keys are an error.
6. Hoist imports: dedupe by `from`, merge `named` specifiers, sort.

Wrap every rendered block in sentinels:

```
{/* @scaffold:begin better-auth */}
...
{/* @scaffold:end better-auth */}
```

Keep the `ai-startup:begin` and `ai-startup:end` markers in output files.
`ai-startup add` resolves the saved selections and their union with the request.
It checks touched regions against the previous plan, composes the new bodies
in priority order and adds only missing imports. It refuses file collisions
and conflicting managed edits before applying changes. It preserves local
secrets and connector UIDs. Package installs and Eve registry commands run
separately after local file changes. Each successful Eve install is recorded
so retries skip earlier successes.

---

## Executor

`engine/execute.ts`. Strict order:

1. Preflight the full plan before writes: refuse occupied destinations, collisions,
   unsafe paths/traversal, symlink escapes, and normalized/case path conflicts.
   Reject conflicting scripts/import bindings as well as file/env/package conflicts.
2. Create the owned target, copy base and feature trees in dependency order, write
   merged `package.json`, and apply only declared injections.
3. Generate fresh secrets in execution only. Write placeholder-only `.env.example`
   and ignored `.env.local`; never overwrite an existing env file or print its values.
4. Write versioned `.ai-startup.json`, vendored `SETUP.md`, and standalone ignore/tooling
   files. Setup documents required credentials, resources, and manual commands.
5. Perform **one** package install, then format with the pinned Biome version.
6. Only with explicit opt-in, initialize a new Git repository/initial commit after
   canonical files exist; never mutate a parent repository or commit secrets.
7. Print source-generation status and the remaining setup/verification checklist.

All source steps work offline except installation. Secrets never enter plans, logs,
snapshots, canonical comparisons, or tarballs. On cancellation/install/write failure,
report the failed step and partial owned output; never erase pre-existing user state
or report success. Define and test owned cleanup/recovery before shipping.

`VercelStep` is setup metadata, not automatic provisioning authorization. First-release
generation ships reviewed instructions, not live guide output or cloud mutations.
Any future optional setup executor requires explicit target, consent, and budget;
a requested action that fails is FAIL/BLOCKED, not a silently skipped success.
Generated code, configured resources, and verified behavior are separate statuses.

---

## Acceptance criteria

The engine is ready for the feature-selection/packed-consumer gates when:

1. Generation of a named, versioned core reference selection matches the independent
   `examples/reference-app/` source inventory byte-for-byte after pinned formatting
   and specified marker handling. This is not an all-platform-SDK fixture. Declare
   the inventory before extraction: authored source/assets/config compare exactly;
   generator metadata, package/tooling/setup files are asserted against separate
   fixtures; secrets, Git state, installed modules, and runtime/build outputs are
   excluded and checked separately for safety. Missing/unexpected authored files fail.
2. `--dry-run` prints a `Plan`, makes no network calls, and touches no files.
3. Base, core, each supported feature with its forced/transitive dependency closure,
   and critical supported combinations install, typecheck, and build independently.
   Unselected integrations need no credentials. Selected integrations actually work
   after documented setup and pass focused behavior checks; smoke alone is not proof.
4. Catalog/resolver/planner/executor tests cover their specified invalid selections,
   cycles, collisions, malformed anchors, unsafe paths, and partial failures, with
   useful error messages. Eight algorithm steps are not eight failure modes.
5. Plan output for a fixed feature set is identical across 100 successful runs,
   including reordered selections/catalog discovery and different cwd/target roots.
6. Repeating generation into an occupied directory cleanly refuses without mutation;
   no user file or secret is overwritten. No cloud/Git side effects occur by default.

Keep the reference oracle independent; never regenerate it just to make equality
pass. The first-release consumer gate packs the actual CLI, installs that tarball
outside the workspace, and proves feature selection, generation, install/build, and
app behavior. The packed smoke also exercises repeatable additions. This contract is not a claim that any generator checks have passed.
