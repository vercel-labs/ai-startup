// The feature catalog. `forced` entries always ship and are never offered as
// a choice. Everything else is a real choice.
//
// Dependency versions are the exact pins the reference application was built
// and verified against. Changing one here changes what every generated app
// installs, so treat them as part of the contract.

import { defineFeature, type Feature } from "@ai-startup/feature-kit";
import { TOKENS } from "../engine/plan.ts";

/* -------------------------------------------------------------------------- */
/* Core — always installed                                                    */

const core = defineFeature({
  id: "core",
  label: "Core application",
  group: "core",
  description:
    "Next.js, Tailwind, vendored shadcn UI and the light/dark theme.",
  forced: true,
  noTemplate: true,
  env: [
    {
      key: "APP_URL",
      source: "user",
      required: false,
      example: "http://localhost:3000",
      description:
        "Public origin of the app. Defaults to the local dev origin.",
    },
  ],
  setup: [
    {
      id: "preflight",
      title: "Check Vercel CLI",
      kind: "manual",
      detail: "Verify the CLI and signed-in account before provisioning.",
    },
    {
      id: "vercel-link",
      title: "Link a Vercel project",
      kind: "vercel-link",
      detail:
        "Creates or attaches a Vercel project so the database, connectors, and deployments all land in the same place.",
    },
  ],
});

const database = defineFeature({
  id: "neon-database",
  label: "Neon Postgres + Drizzle",
  group: "core",
  description:
    "Serverless Postgres with Drizzle schema and migrations tooling.",
  forced: true,
  noTemplate: true,
  env: [
    {
      key: "DATABASE_URL",
      source: "neon",
      required: true,
      example: "postgresql://user:password@host/db?sslmode=require",
      description: "Pooled Neon connection string used at request time.",
    },
    {
      key: "DATABASE_URL_UNPOOLED",
      source: "neon",
      required: false,
      example: "postgresql://user:password@host/db?sslmode=require",
      description:
        "Direct Neon connection used by schema tooling. Falls back to DATABASE_URL.",
    },
  ],
  setup: [
    {
      id: "neon",
      title: "Provision a Neon database",
      kind: "vercel-integration",
      argv: ["install", "neon", "--name", TOKENS.projectName, "--no-env-pull"],
      interactive: true,
      detail:
        "Connects Neon to Development. Agent setup checks project resources and the team plan first. Review any required provider terms yourself.",
    },
    {
      id: "env-pull",
      title: "Pull development environment variables",
      kind: "vercel-env-pull",
      detail:
        "Writes the Neon connection strings into .env.local without printing them.",
    },
    {
      id: "db-push",
      title: "Apply the schema to your development database",
      kind: "db-push",
      detail:
        "Runs drizzle-kit push against DATABASE_URL, printing the SQL as it applies it. Statements that drop or truncate data still ask first. Use versioned migrations for production, never this.",
    },
  ],
  setupNotes: `
Vercel-managed Neon URLs can omit the password. The app and \`db:push\`
use short-lived integration tokens. If local access expires, pull the
Development environment again with \`npx ai-startup setup\`. For a manual
connection, set \`APP_DATABASE_URL\` and optionally \`APP_DATABASE_URL_UNPOOLED\`
for the same branch. Apply migrations separately to each hosted database.
Never commit connection strings.

Drizzle's \`db:push\` is for a disposable development database. It prints the SQL
it applies and asks before any statement that loses data; baseline an existing
database explicitly instead of pushing into it.
`,
});

const auth = defineFeature({
  id: "better-auth",
  label: "Email/password authentication",
  group: "core",
  description:
    "Better Auth with sessions in your Neon database, sign-in/sign-up screens, and a protected dashboard.",
  forced: true,
  noTemplate: true,
  requires: ["neon-database"],
  env: [
    {
      key: "BETTER_AUTH_SECRET",
      source: "generated",
      generate: "secret32",
      required: true,
      description: "Signing secret for session cookies. One per environment.",
    },
    {
      key: "BETTER_AUTH_URL",
      source: "user",
      required: true,
      example: "http://localhost:3000",
      description:
        "Origin the app is served from. On Vercel, omit it to use the platform hostname.",
    },
  ],
});

const agent = defineFeature({
  id: "eve-agent",
  label: "eve assistant",
  group: "core",
  description:
    "A durable eve agent at /dashboard/agent, authenticated by your app session and scoped per user.",
  forced: true,
  noTemplate: true,
  requires: ["better-auth"],
  injections: [
    {
      // Outermost wrapper: eve owns the extra build that compiles the agent
      // service alongside the Next.js app.
      anchor: "next-config",
      kind: "wrap",
      priority: 10,
      content: 'withEve($children, { eveBuildCommand: "pnpm build:agent" })',
      imports: [{ from: "eve/next", named: ["withEve"] }],
    },
  ],
  env: [
    {
      key: "AI_GATEWAY_API_KEY",
      source: "user",
      required: false,
      description:
        "Server-only Vercel AI Gateway key. A linked Vercel project can supply OIDC instead. Model availability depends on the team; larger models are billed to the team.",
    },
  ],
  setup: [
    {
      id: "gateway-models",
      title: "Check AI Gateway model access",
      kind: "gateway-check",
      detail:
        "Asks AI Gateway whether this team can use the models in agent/agent.ts. Primary and fallback availability depend on the team’s access.",
    },
  ],
  setupNotes: `
The assistant is disabled until it can reach a model. Supply
\`AI_GATEWAY_API_KEY\` locally, or link the project so \`VERCEL_OIDC_TOKEN\`
covers it. Check model availability for this team. A successful
build does not verify primary or fallback access. \`agent/agent.ts\` caps a session at $10 of token cost; that is a checkpoint
that pauses the session, not a guaranteed spending cap.
`,
});

const sandbox = defineFeature({
  id: "agent-sandbox",
  label: "Agent sandbox",
  group: "agent",
  description:
    "Gives the assistant an isolated VM for shell, read, and write tools, with deny-all egress.",
  forced: true,
  requires: ["eve-agent"],
  scripts: {
    "test:sandbox":
      "node --conditions=react-server --test tests/sandbox.test.mjs",
  },
  setupNotes: `
eve picks the provider when it prepares the sandbox: Vercel Sandbox when built
on Vercel, otherwise Docker when a daemon is running. Without Docker, local
\`pnpm dev\` falls back to just-bash, which cannot close the network, so the
deny-all policy makes sandbox tools fail with a "Start Docker" error instead of
running with egress. Start Docker for local shell tools. Sandboxes can
provision resources and incur charges. Review credentials, egress, budget,
retention, and cleanup before enabling it for real users.
`,
});

// Firewall and Observability are platform services Vercel runs on every
// project. Nothing here configures them, so a toggle would change nothing;
// they are forced so every generated SETUP.md documents them.
const observability = defineFeature({
  id: "observability",
  label: "Vercel Observability",
  group: "insight",
  description:
    "Metrics, runtime logs, and Agent Runs, collected by Vercel for the deployed app. No code.",
  forced: true,
  noTemplate: true,
  setupNotes: `
Collection starts once the project serves traffic; there is nothing to enable
and nothing to install. The dashboard's Observability tab is the primary
surface, and the CLI reads the same data: \`vercel metrics schema\` lists
queryable metrics, \`vercel metrics <metric>\` queries them, and
\`vercel agent-runs list\` (with \`inspect\` and \`trace\` for a run id) shows
what the assistant did. Local development produces no Observability data, and
log retention past the included window bills — watch Spend Management.
`,
});

const firewall = defineFeature({
  id: "firewall",
  label: "Vercel Firewall",
  group: "security",
  description:
    "Vercel's automatic DDoS mitigations for the deployed app. Custom rules and IP blocks are yours to add.",
  forced: true,
  noTemplate: true,
  setupNotes: `
System mitigations are always on; everything else is project configuration,
not app code, and none ships by default. \`vercel firewall status\` shows the
live rules in execution order, \`vercel firewall rules\` and
\`vercel firewall ip-blocks\` stage draft changes, and
\`vercel firewall publish\` makes them live. Attack mode
(\`vercel firewall attack-mode enable\`) challenges every visitor, so it is
for an incident, not a default. Regional Firewall limits are platform quotas,
not per-app rate limits — the app's own admission checks (auth, billing, bot
protection) stay in charge of what the firewall does not decide.
`,
});

/* -------------------------------------------------------------------------- */
/* Optional                                                                   */

const blog = defineFeature({
  id: "blog",
  label: "Markdown blog",
  group: "content",
  description:
    "Static /blog built from Markdown in _posts/, prerendered at build time.",
  recommended: true,
  scripts: {
    "test:blog": "node --conditions=react-server --test tests/blog.test.mjs",
  },
  dependencies: {
    "gray-matter": "4.0.3",
    remark: "15.0.1",
    "remark-html": "16.0.1",
  },
  injections: [
    {
      anchor: "nav",
      kind: "append",
      priority: 20,
      content: `<Link
  href="/blog"
  className="px-2.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
>
  Blog
</Link>`,
    },
  ],
  setupNotes: `
Posts are Markdown files in \`_posts/\`; the filename is the slug. Front matter
requires \`title\`, \`excerpt\`, an ISO 8601 \`date\`, and \`author.name\`. A
missing field fails the build rather than rendering a blank. The committed posts
are placeholders about the template — replace them.
`,
});

const integrations = defineFeature({
  id: "integrations",
  label: "Integrations page (Vercel Connect)",
  group: "connection",
  description:
    "A /dashboard/integrations page where each user authorizes their own third-party accounts for the assistant.",
  // Turned on by picking at least one integration, so the page never ships
  // with an empty catalog.
  implied: true,
  scripts: {
    "test:integrations":
      "node --conditions=react-server --test tests/integrations.test.mjs tests/connect.test.mjs",
  },
  dependencies: { "@vercel/connect": "2.9.2" },
  injections: [
    {
      anchor: "sidebar-nav",
      kind: "append",
      priority: 20,
      content: `{
  title: "Integrations",
  url: "/dashboard/integrations",
  icon: <PlugIcon />,
},`,
      imports: [{ from: "lucide-react", named: ["PlugIcon"] }],
    },
  ],
  setup: [
    {
      id: "connect",
      title: "Create the Vercel Connect connectors",
      kind: "vercel-connect",
      detail: "Each person authorizes their own account after signing in.",
    },
  ],
  setupNotes: `
Tokens live in Vercel Connect, scoped to the signed-in user. The app stores
none and the model never sees one. Status on the page is a live probe, so
\`Connected\` means a real grant exists and \`Disconnect\` revokes it.
`,
});

const analytics = defineFeature({
  id: "analytics",
  label: "Vercel Web Analytics",
  group: "insight",
  description: "Page-view analytics, mounted once in the root layout.",
  recommended: true,
  noTemplate: true,
  dependencies: { "@vercel/analytics": "2.0.1" },
  injections: [
    {
      anchor: "app-scripts",
      kind: "append",
      priority: 10,
      content: "<Analytics />",
      imports: [{ from: "@vercel/analytics/next", named: ["Analytics"] }],
    },
  ],
  setupNotes: `
Reporting starts once Web Analytics is enabled for the linked Vercel project.
Local development needs no credentials.
`,
});

const speedInsights = defineFeature({
  id: "speed-insights",
  label: "Vercel Speed Insights",
  group: "insight",
  description: "Real-user Core Web Vitals for the deployed app.",
  recommended: true,
  noTemplate: true,
  dependencies: { "@vercel/speed-insights": "2.1.0" },
  injections: [
    {
      anchor: "app-scripts",
      kind: "append",
      priority: 20,
      content: "<SpeedInsights />",
      imports: [
        { from: "@vercel/speed-insights/next", named: ["SpeedInsights"] },
      ],
    },
  ],
  setupNotes: `
Enable Speed Insights for the linked Vercel project before relying on the data.
`,
});

const botProtection = defineFeature({
  id: "bot-protection",
  label: "BotID on auth endpoints",
  group: "security",
  description:
    "Vercel BotID classification on the sign-up and sign-in POST routes.",
  recommended: true,
  scripts: {
    "test:botid": "node --conditions=react-server --test tests/botid.test.mjs",
  },
  dependencies: { botid: "1.5.15" },
  injections: [
    {
      anchor: "instrumentation-client",
      kind: "append",
      content:
        "if (process.env.NEXT_PUBLIC_VERCEL_ENV) initBotId({ protect: botIdProtectedRoutes });",
      imports: [
        { from: "botid/client/core", named: ["initBotId"] },
        { from: "@/lib/botid", named: ["botIdProtectedRoutes"] },
      ],
    },
    {
      anchor: "bot-protection",
      kind: "append",
      content: `const rejection = await rejectAuthBots(request);
if (rejection) return rejection;`,
      imports: [{ from: "@/lib/botid", named: ["rejectAuthBots"] }],
    },
  ],
  setupNotes: `
Enable BotID for the linked Vercel project before relying on production
enforcement. Local and non-Vercel development use BotID's development
behaviour because hosted classification is unavailable there. It complements
rather than replaces authentication or rate limiting.
`,
});

const billing = defineFeature({
  id: "billing",
  label: "Stripe subscriptions",
  group: "billing",
  description:
    "Free, Pro ($4.99/mo), and Team ($19.99/mo) tiers with monthly assistant token quotas. The dashboard becomes a paywall: users pick a plan before they get in.",
  requires: ["better-auth", "eve-agent"],
  scripts: {
    "test:billing":
      "node --conditions=react-server --test tests/billing.test.mjs",
  },
  dependencies: { stripe: "23.3.0" },
  env: [
    {
      key: "STRIPE_SECRET_KEY",
      source: "vercel",
      required: true,
      example: "sk_test_...",
      description:
        "Stripe secret key. The Vercel Marketplace Stripe integration supplies it; sandbox keys until you import a live account.",
    },
    {
      key: "STRIPE_WEBHOOK_SECRET",
      source: "user",
      required: true,
      example: "whsec_...",
      description:
        "Signing secret of the webhook endpoint that delivers subscription events. Locally this is the `stripe listen` secret; on Vercel it belongs to the hosted endpoint the setup walkthrough creates.",
    },
  ],
  injections: [
    {
      anchor: "env-schema",
      kind: "append",
      content: `STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/),
STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),`,
    },
    {
      anchor: "schema-exports",
      kind: "append",
      content: 'export { agentUsage, subscription } from "./billing";',
    },
    {
      // drizzle-kit push manages only the tables its filter names, so the
      // billing tables are skipped unless the feature adds them here.
      anchor: "db-tables",
      kind: "append",
      content: `"subscription",
"agent_usage",`,
    },
    {
      anchor: "sidebar-nav",
      kind: "append",
      priority: 40,
      content: `{
  title: "Billing",
  url: "/dashboard/billing",
  icon: <CreditCardIcon />,
},`,
      imports: [{ from: "lucide-react", named: ["CreditCardIcon"] }],
    },
    {
      anchor: "landing-sections",
      kind: "append",
      priority: 60,
      content: "<PricingSection />",
      imports: [
        { from: "@/components/pricing-section", named: ["PricingSection"] },
      ],
    },
    {
      anchor: "nav",
      kind: "append",
      priority: 30,
      content: `<Link
  href="/pricing"
  className="px-2.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
>
  Pricing
</Link>`,
    },
    {
      // A signed-in user without a chosen plan picks one before the dashboard
      // renders. Free counts as a choice, so this is a wall, not a toll.
      anchor: "dashboard-gate",
      kind: "append",
      content:
        'if (!(await readSubscription(session.user.id))) redirect("/plans");',
      imports: [
        { from: "@/lib/billing/subscription", named: ["readSubscription"] },
      ],
    },
    {
      // Reads stay open so an over-quota user can still see their transcript;
      // anything that would start a model call is refused.
      anchor: "agent-admission",
      kind: "append",
      content: `if (request.method === "POST" && sessionId && (!action || action === "compact")) {
  const denial = await agentAdmission(session.user.id);
  if (denial) throw new ForbiddenError(denial);
}`,
      imports: [{ from: "@/lib/billing/usage", named: ["agentAdmission"] }],
    },
    {
      anchor: "agent-message-admission",
      kind: "append",
      content: `if (auth) {
  if (!eve.sessionId) {
    const denial = await agentAdmission(auth.principalId);
    if (denial) throw new ForbiddenError(denial);
  }
  if (files.length) {
    const { remaining } = await readQuota(auth.principalId);
    if (files.reduce((sum, file) => sum + file.size, 0) > attachmentByteLimit(remaining))
      throw new HttpError(403, { code: "attachment_budget" });
  }
}`,
      imports: [
        { from: "@/lib/billing/usage", named: ["readQuota"] },
        { from: "@/lib/agent/upload-budget", named: ["attachmentByteLimit"] },
        { from: "eve/channels/auth", named: ["HttpError"] },
      ],
    },
    {
      anchor: "schedule-admission",
      kind: "append",
      content: "if (await agentAdmission(owner.id)) return null;",
      imports: [{ from: "@/lib/billing/usage", named: ["agentAdmission"] }],
    },
    {
      // Every model call is clamped and charged to the session's user before
      // it is sent, so a reply cut off by Stop is still metered.
      anchor: "agent-model",
      kind: "wrap",
      content: "meteredModel($children)",
      imports: [{ from: "@/lib/billing/model", named: ["meteredModel"] }],
    },
  ],
  setup: [
    {
      id: "stripe-install",
      title: "Connect Stripe through the Vercel Marketplace",
      kind: "vercel-integration",
      argv: [
        "install",
        "stripe",
        "--name",
        TOKENS.projectName,
        "--no-env-pull",
      ],
      interactive: true,
      detail:
        "Connects Stripe and stores STRIPE_SECRET_KEY on the linked project. Agent setup uses a sandbox. Only the interactive walkthrough offers live account import.",
    },
    {
      id: "stripe-catalog",
      title: "Create the Pro and Team products and prices in Stripe",
      kind: "stripe-catalog",
      detail:
        "Runs the Stripe CLI with the key from .env.local. Each tier gets a product and a monthly price carrying the lookup key the app resolves at runtime; tiers that already exist are left alone.",
    },
    {
      id: "stripe-webhook",
      title: "Create the Stripe webhook endpoints",
      kind: "stripe-webhook",
      detail:
        "Writes the local `stripe listen` signing secret into .env.local and, when the app is deployed, registers a hosted endpoint for the production URL and stores its secret on Vercel.",
    },
  ],
  setupNotes: `
Prices are found by lookup key (\`pro_monthly\`, \`team_monthly\`), never by a
hard-coded price ID, so you can re-point a key at a new price in Stripe
without a deploy. Token quotas live in \`lib/billing/plans.ts\`; every
model call is metered by \`lib/billing/model.ts\`, which charges a call its
most before it is sent and its real usage when it finishes, and
\`agent/hooks/usage.ts\` stops a reply once it uses up the month's allowance; a new message is refused while the
allowance is spent. Local development needs
\`stripe listen --forward-to localhost:3000/api/billing/webhook\` running for
subscription changes to reach the app. Sandbox keys stay in place until you
import a live Stripe account on the Marketplace resource; redeploy afterwards.
`,
});

const internal = defineFeature({
  id: "internal",
  label: "Internal workspace",
  group: "core",
  description: "Invite-only team access, private chats and shared Eve skills.",
  implied: true,
  scripts: {
    "workspace:owner":
      "node --conditions=react-server --env-file-if-exists=.env.local --import tsx scripts/workspace-owner.ts",
  },
  injections: [
    {
      anchor: "schema-exports",
      kind: "append",
      content: 'export { workspaceMember } from "./workspace";',
    },
    {
      anchor: "db-tables",
      kind: "append",
      content: '"workspace_member",',
    },
    {
      anchor: "schedule-admission",
      kind: "append",
      content:
        "if (!(await activeMember(owner.id))) { await schedule.disable(); return null; }",
      imports: [{ from: "@/lib/workspace/access", named: ["activeMember"] }],
    },
  ],
  setupNotes: `
After applying the schema, run \`pnpm run workspace:owner you@example.com\` against
the database used by the workspace. Replace the example with your own address.
Open the printed /sign-up link on that installation. The invitation is private,
single-use and expires in 48 hours. Use Settings to invite other people.
One project and database serve one team. Use a separate database for each team.
Chats, connected accounts and schedules belong to individuals.

### Customize the assistant

Edit \`agent/instructions.md\` for shared guidance. Copy a folder like
\`agent/skills/weekly-update/\`, give it a new name and edit the description and
steps in \`SKILL.md\`. Review changes in Git and redeploy. The Skills page lists
Eve's compiled skills and opens each in an editable private chat.

For shared channels or tasks, run \`npx ai-startup add channel/slack\` or
\`npx ai-startup add extension/board\` (experimental). Check access before
deploying. Channels and registry connections have their own permissions.
Review AI Gateway budgets for this project.
`,
});

const deploy = defineFeature({
  id: "deploy",
  label: "Deploy to Vercel",
  group: "core",
  description: "Adds the guided first deployment to the setup walkthrough.",
  noTemplate: true,
  recommended: true,
  setup: [
    {
      id: "env-upload",
      title: "Store deployment secrets",
      kind: "vercel-env-add",
      detail:
        "Creates separate auth secrets for Preview and Production. Existing secrets are preserved. The local secret stays private.",
    },
    {
      id: "deploy",
      title: "Deploy to Vercel",
      kind: "vercel-deploy",
      argv: ["deploy"],
      detail:
        "A first deployment may go to Production. Resuming setup verifies a recorded deployment without submitting another.",
    },
  ],
});

export const features: Feature[] = [
  core,
  database,
  auth,
  agent,
  sandbox,
  blog,
  integrations,
  analytics,
  speedInsights,
  observability,
  botProtection,
  firewall,
  billing,
  internal,
  deploy,
];

/** What the interactive selector offers: not forced, not implied by something else. */
export const optionalFeatureIds: string[] = features
  .filter((feature) => !feature.forced && !feature.implied)
  .map((feature) => feature.id);

export const featureById: Record<string, Feature> = Object.fromEntries(
  features.map((feature) => [feature.id, feature]),
);
