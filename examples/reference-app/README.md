# Reference application

The hand-built reference for a functional AI-native startup template: a marketing
landing page with `/sign-up` and `/dashboard` CTAs, a Markdown blog at `/blog`,
email/password auth, a protected dashboard, and one lightweight EVE assistant at
`/dashboard/agent`. The goal is a small starting point for a product, not a
dashboard of platform SDK demos.

The stack is Next.js, Tailwind 4, light/dark themes, vendored shadcn components,
Neon + Drizzle, Better Auth, and EVE. UI provenance is in
[SHADCN-PROVENANCE.md](SHADCN-PROVENANCE.md). `/api/health` and the read-only
`/api/health/database` check remain development aids, not the user journey.

`npx ai-startup` (`packages/cli`) selects features and generates this kind of app.
This reference is the oracle: `packages/cli/scripts/sync-templates.mjs` extracts it
into the CLI's templates, so change behavior here first. The current
landing/navigation and Stripe removal passed a full build and local routing checks.

## App setup

Use Node.js 24+ and pnpm 11.5.2. From the workspace root:

```sh
pnpm install
```

Configure this app's ignored `.env.local` with:

- `DATABASE_URL`: the Neon development connection.
- `BETTER_AUTH_SECRET`: a signing secret of at least 32 characters.
- `BETTER_AUTH_URL`: the app origin, locally `http://localhost:3000`.
- `STRIPE_SECRET_KEY`: a Stripe sandbox secret key (the Vercel Marketplace Stripe
  integration supplies one), and `STRIPE_WEBHOOK_SECRET`: the signing secret
  `stripe listen --forward-to localhost:3000/api/billing/webhook` prints. Both are
  required because this app carries the billing feature; see Billing below.
- Optional `APP_URL` (defaults to that local origin) and `DATABASE_URL_UNPOOLED`
  (used by schema tooling when present). Next.js sets `NODE_ENV`.

Never commit secrets or point local tests at production. Apply the app/auth
schema to a verified development database before use. `pnpm --filter reference-app
db:push` loads `.env.local`, prints the SQL, and applies it; it stops to ask only for destructive
changes. Production requires versioned migrations/baselining, not this development
bootstrap.

When running `pnpm dev` outside Vercel, the assistant also supports the
older `agent_usage` table keyed by stream position. If `conversation` is
missing, it stores the account, session ID, title and update time in
`.eve/local-chats/index.sqlite` on this machine. Eve still stores the
transcript. This mode does not change the database schema. Restart the dev
server after upgrading the schema. The local history index is not imported
into Postgres, so those chats will no longer appear in the sidebar.

```sh
pnpm --filter reference-app dev
```

Open http://localhost:3000 for the sample product homepage. Visit
http://localhost:3000/sign-up to create an account or `/sign-in` to sign in.
Better Auth stores sessions in Neon. `app/dashboard/layout.tsx` and the private APIs validate them server-side,
and `/sign-in` and `/sign-up` send an already signed-in visitor to `/dashboard/agent`.
`proxy.ts` only performs optimistic redirects. OAuth and email verification/reset
delivery are not configured. Auth forms require JavaScript and wait for hydration
before submitting.

The ai-startup package site and docs live in [apps/web](../../apps/web).
The sample homepage, product, pricing, and blog pages share the layout in `app/(marketing)/`. The sign-in and
sign-up forms live in `app/(auth)/`. Everything under `app/dashboard/` renders full-bleed inside the shadcn `dashboard-01`
sidebar layout from `app/dashboard/layout.tsx`. `/dashboard` itself redirects to
`/dashboard/agent`. The sidebar's account menu shows the signed-in user from the
server session and signs out through Better Auth.

## Blog

`/blog` follows the [Next.js blog starter kit](https://vercel.com/templates/next.js/blog-starter-kit):
posts are Markdown files in `_posts/`, front matter is parsed by `gray-matter`, and
bodies become HTML through `remark`. `lib/blog/posts.ts` reads the directory and
`lib/blog/markdown.ts` does the conversion; both are `server-only`.

The filename is the slug, so `_posts/writing-a-post.md` is served at
`/blog/writing-a-post`. Front matter requires `title`, `excerpt`, an ISO 8601
`date`, and `author.name`; `author.role` is optional. A missing field or an
unparseable date fails the build rather than rendering a blank field. Posts sort
newest first.

Reading happens during `next build`, so the index and every post prerender to
static HTML and nothing touches the filesystem at request time. The slug route
sets `dynamicParams = false`, which makes an unknown slug a 404 instead of a
request-time read. `remark-html` keeps its sanitizing default, so raw HTML in a
post is dropped rather than rendered.

`/blog` is outside the `proxy.ts` matcher, so it stays readable signed in or out,
unlike `/` which sends a signed-in visitor to the dashboard. The index and the
three most recent posts on the landing page both use `components/post-card.tsx`;
each card is a single link, so nothing inside one may become interactive.
Post bodies are styled by `.blog-prose` in `app/globals.css`, alongside the
existing `.sd-prose` chat styles. The committed posts are placeholders about the
template itself — replace them.

## Agent setup and customization

Supply a server-only `AI_GATEWAY_API_KEY` or valid linked-project
`VERCEL_OIDC_TOKEN`. Restart the app and sign in: `/dashboard` redirects to
`/dashboard/agent`, which renders `components/agent-chat.tsx`, built from the vendored
AI Elements components. The sidebar lists recent chats by last activity. Each
chat has a URL. The sidebar loads history in pages, and reopening a chat reuses
its recent transcript when available. Internal workspaces can attach photos and
PDFs; subscription chats accept text only. Model
calls incur usage charges. No automatic clone, `eve init`, Sandbox provisioning, or
extra service is required for basic chat.

- `agent/instructions.md`: the assistant's standing voice, its rule to use
  provider-native identity for "my" requests rather than silently broadening
  scope, how to find connection tools with `eve__search` and call them with
  `eve__tool` without prompting sign-ins for services the user did not name,
  and its use of the isolated `/workspace`.
- `lib/agent/chat-models.json`: sets the model picker and the order for **Auto**.
  In `automatic`, the first model is primary and the rest are Gateway fallbacks.
  `agent/agent.ts` uses this order and meters model calls in the subscription app.
- `agent/connections/integrations.ts`: one dynamic resolver that, on each turn,
  reads the signed-in user's Connect statuses and registers an MCP connection only
  for the integrations they have connected. See Integrations below.
- `agent/sandbox/sandbox.ts`: the isolated `/workspace` used by the default `bash`,
  `read_file`, and `write_file` tools. See Sandbox below.

`agent.ts` sets one limit, `limits.sessionUsage`: $10 of reported token cost or
40,000,000 new input tokens per window, whichever comes first. Crossing it
pauses the session and asks the user to approve another window. eve's other
defaults still apply: no output-token cap, and sessions end after 30 idle days.
Nothing here is a guaranteed spending cap.

`agent/channels/eve.ts` exposes health, sessions, schedules and the connection
OAuth callback. Better Auth protects the session and schedule routes.
The callback stays unauthenticated because eve puts a single-use capability token in
its path and Vercel Connect completes authorizations server-side without a cookie;
filtering it out makes a parked turn unresumable. The channel associates each accepted Eve session with the
signed-in user in the `conversation` table. Neon stores the session ID, owner,
first 80 characters of the opening message, and last activity time. Eve stores
the transcript in Workflow, subject to its session and retention settings.
Run `pnpm db:push` against your development database before using this version.
Earlier cookie-only conversations have no database entry and cannot be listed.

## Personal schedules

Ask the assistant “Every weekday at 9 AM, summarize the latest AI news with links.”
Review the task, timing and time zone, then approve. Open `/dashboard/schedules`
to run, pause, resume or delete it. Ask in chat to change the timing. Each run
rechecks the creator's account and quota and starts a new chat. No email or push
notification is sent. Connection tools must declare read-only behavior to run
without review. A scheduled run cannot wait for approvals or sign-in.

`agent/schedules/tasks.ts` uses Eve dynamic schedules. Vercel Schedules and
Queues provide automatic delivery on Vercel. Plain `eve dev` keeps schedules
in memory until restart and has no background clock. Use **Run now** locally.
Self-hosted production requires a custom Eve schedule provider.

## Integrations (Vercel Connect)

`/dashboard/integrations` lists the third-party accounts a signed-in user can let
the assistant read. The catalog is `lib/integrations.ts`: one entry per service with
its name, description, MCP URL, and Vercel Connect connector UID. The page renders
that catalog with a live status per service, and the agent reads the same catalog.

`agent/connections/integrations.ts` is a single `defineDynamic` resolver. On each
turn it asks Connect for the signed-in user's status per integration and registers
an MCP client connection only for the services that user has connected, keyed by
connector, with `connect(<connector-uid>)` from `@vercel/connect/eve` as auth. The
token is user-scoped and belongs to the user the eve channel authenticated, not to
the app; Connect stores and refreshes it, this app persists none, and the model
never sees one. Because unconnected services are never registered, the model
cannot search them or ask the user to sign in to something they never chose; the
integrations page is the one place grants are made, checked, and revoked.

Adding an integration is one entry in `lib/integrations.ts`. The connector UID it
carries must match a connector attached to this project.

Nothing is connectable until an operator creates each connector and attaches it to
this project. Run these from this directory so Connect picks up the project
context, and use the `--name` that matches the UID the catalog entry carries:

```sh
vercel link
vercel connect create notion --connection-method mcp --name ai-startup
vercel connect create github --name ai-startup
vercel connect create vercel --connection-method mcp --name ai-startup
vercel connect create google --connection-method oauth --name ai-startup --data @google-oauth.json
vercel env pull
```

Copy the UID the CLI prints into the catalog rather than assuming it.
The commands above yield `notion/ai-startup`, `github/ai-startup`,
`vercel/ai-startup`, and `google/ai-startup`, not
`mcp.notion.com/ai-startup`, `api.githubcopilot.com/ai-startup`,
or `gmailmcp.googleapis.com/ai-startup`.

GitHub and Google are the cases where the connector and the
MCP server are registered separately. `github` and `google`
are Vercel-curated connectors for those products, and the user token each
issues is what `https://api.githubcopilot.com/mcp/` and
`https://gmailmcp.googleapis.com/mcp/v1` accept as a bearer
credential, so the catalog entry holds the MCP URL and the connector only
supplies the token. Registering GitHub's MCP URL as its own connector fails with
`OAuth client creation failed`, because that path needs the provider to support
dynamic client registration and GitHub does not. Google is customer-managed:
you register the OAuth client with Google Cloud and pass `clientId` /
`clientSecret` through `--data @<file>`.

Adding an integration is one `lib/integrations.ts` entry and one
`vercel connect create`. For a service Vercel curates, name the service and
pick the method explicitly, as above.
Passing the MCP URL instead (`vercel connect create https://mcp.notion.com/mcp`)
routes to automatic registration against Vercel's own OAuth app, which fails with
`Connect is not enabled for this team` unless the team has that entitlement.
`https://mcp.vercel.com` fails the same way while `vercel --connection-method mcp`
succeeds, so reach for the curated form first. An arbitrary MCP URL that Vercel
does not curate has no such gate. Either way,
`--data @<file>` supplies your own OAuth client when neither path fits.

Until a connector exists the page reports the integration as `Not configured`,
and the resolver never registers it for anyone.
Status is a live probe: the page asks Connect for a user token, so `Connected`
means a real grant exists, and `Disconnect` revokes it. Connect completes the
OAuth exchange itself and returns the browser to the page, so this app never
handles an authorization code or a refresh token. The callback origin comes from
`BETTER_AUTH_URL`, the platform-derived origin, never an inbound `Host` header.

The resolver runs at the start of every turn, so a grant added during an existing
conversation is available on the next message. A grant that expires mid-turn parks
the turn on eve's authorization request, and `components/agent-chat.tsx` renders
that sign-in link.

## Billing (Stripe)

`lib/billing/plans.ts` defines three tiers — Free, Pro ($4.99/month), Team
($19.99/month) — each with a monthly quota of assistant tokens. It is pure data
with no server imports, so the landing page's `PricingSection`, the `PlanPicker`,
and the offline `tests/billing.test.mjs` all read the same table. Paid tiers are
resolved to Stripe prices by lookup key (`pro_monthly`, `team_monthly`) at request
time, never by a hard-coded price ID.

The dashboard is a paywall: `app/dashboard/layout.tsx` sends a signed-in user with
no `subscription` row to `/plans`, where choosing Free inserts the row and choosing
a paid tier starts Stripe Checkout (`lib/billing/checkout.ts`). Checkout returns to
`/dashboard/billing?session_id=…`, which syncs the new subscription immediately and
drops the query; `app/api/billing/webhook/route.ts` keeps the row in sync afterwards
by re-fetching the subscription named in each event, so out-of-order deliveries
cannot regress state. Anything that moves money is confirmed on a Stripe-hosted
page: a first paid plan through Checkout, a switch between paid tiers through the
customer portal's update-confirmation flow (`lib/billing/checkout.ts`,
`openPlanChange`), which shows the proration before the customer agrees. A
downgrade to Free is confirmed in an in-app dialog and cancels at period end; a
scheduled downgrade can be undone by choosing the paid plan again. The portal
itself runs on a configuration the app owns (`lib/billing/portal.ts`): found by
its `metadata.app` tag, created on first use, and re-pointed when a lookup key
moves to a new price, so no dashboard setup is needed in a fresh account. Hosted
pages return to `/dashboard/billing?refresh=1`, which re-reads the subscription
ahead of the webhook.

Usage is metered by `meteredModel` in `lib/billing/model.ts`, which wraps every model call
(replies, compaction summaries, and retries) in the middleware from
`lib/billing/meter.ts`. Before a call is sent it clamps the call's output to
8,192 tokens and writes an `agent_usage` row holding the most the call can
cost: the UTF-8 bytes of its prompt and tool schemas (a token covers at least
one byte) plus that output cap. When the provider reports usage the row is
replaced by it, and a call cut off by Stop keeps its reservation, because a
provider reports nothing for a stream that never finished. The row is keyed on
a hash of the request, so a retried request replaces its own row. Usage eve
reports for anything else, such as a tool's own model call, is recorded by
`agent/hooks/usage.ts`, keyed on the event's stream position. `agent/channels/eve.ts` asks `agentAdmission` before any non-GET
eve request: no plan or an exhausted monthly quota is refused with a
`ForbiddenError`, while reads stay open so the transcript remains visible.
One message can make many model calls, so the same hook checks the allowance
after each recorded call and cancels the turn once it is spent; the turn
waits for the hook, so no further model call starts.
`/dashboard/billing` shows the plan, the month's usage, and the plan picker.

## Optional feature selection

The core assistant includes EVE's internal Workflow runtime. It does not require
Sandbox execution, Queues, or a standalone Workflow demo. Planned optional selections
are one small real Sandbox example, a minimal queue producer/consumer, and standalone
Workflow only for an actual non-agent orchestration need. Related integrations such
as Blob can be added when useful.

These are not claims that installed SDKs are wired or selectable today. Each offered
integration must work after documented credentials/resource setup and have focused
behavior evidence. No pretend wiring, automatic provisioning, or generic jobs/security/
approval framework. Unselected optional integrations do not block the core template
or future CLI. Keep auth/ownership checks on every selected capability.

## Analytics and BotID

Vercel Web Analytics is mounted once in the root layout. It begins reporting
page views after Web Analytics is enabled for the linked Vercel project; local
development does not require credentials.

BotID protects email signup and signin POST requests. Its client instrumentation
adds the classification signals and the Better Auth route rejects requests that
Vercel classifies as bots. Local and non-Vercel development use BotID's
development behavior because hosted classification is unavailable there. Enable
BotID for the linked project in Vercel before relying on production enforcement;
it complements rather than replaces Better Auth or rate limiting.

## Sandbox

`agent/sandbox/sandbox.ts` gives the assistant an isolated `/workspace` for the
default `bash`, `read_file`, and `write_file` tools. It exports a
`DefaultSandbox` environment, which eve resolves when it prepares the sandbox:
Vercel Sandbox when built on Vercel, otherwise Docker when a daemon is running.
The selector opens it with deny-all egress, 2 vCPUs on Vercel, creates
`/workspace/results` and `/workspace/scratch`, and writes a per-session identity
file from the authenticated principal. Without Docker, `pnpm dev` falls back to
just-bash, which cannot close the network, so sandbox tools fail with a "Start
Docker" error rather than run with egress. The old
`SANDBOX_ENABLED`/`SANDBOX_IMAGE` flags are unused.

Sandboxes can trigger provisioning and charges. Review credentials, egress,
budget, retention, and cleanup before use. Seed files require the folder form
`agent/sandbox/sandbox.ts` plus `agent/sandbox/workspace/**`, not both definitions.
See installed `node_modules/eve/docs/sandbox/index.mdx` for the pinned API.

## Local runtimes and verification

```sh
pnpm --filter reference-app agent:info
pnpm --filter reference-app test:agent:smoke
pnpm --filter reference-app test
pnpm --filter reference-app lint
pnpm --filter reference-app typecheck
pnpm --filter reference-app build
pnpm --filter reference-app start
```

Use `dev`/`start`, not bare `next start`: `scripts/start.mjs` supervises Next and EVE,
waits for EVE health, and stops both. Development scopes `--conditions=react-server`
to EVE. Production needs EVE's `.output` and the rewrite-manifest loopback port
(4274 by default); a conflicting listener fails startup. Logs redact provider errors.
Vercel starts the two services independently; local launch does not deploy.

Template tests cover plain config/native limits,
the sandbox definition, the dynamic connection resolver, and the integration catalog's
shape. These checks make no live model/database calls and do not establish
generated-package or hosted-service behavior.

Plain `test` is offline. `test:database`, `test:smoke`, and `test:auth` need an isolated
development database/schema; production smoke/auth checks also need a build.
Agent smoke/dev checks exercise both local runtimes without model calls; browser
checks require Playwright Chromium. Live agent checks are opt-in and budgeted.

## Deployment

Deploy from the workspace root with project root `examples/reference-app`, cloud
install `corepack pnpm install --frozen-lockfile`, and cloud build `pnpm exec next
build`. `withEve` builds its service through `pnpm build:agent`. `pnpm build` skips
its own `eve build` when `VERCEL` is set for the same reason: that service build
already compiles the agent, and a second one only repeats the sandbox template.
Inspect `vercel deploy --dry --json` and keep secret/transcript/cache exclusions
before uploading.

Use environment-specific signing secrets and database mapping. On Vercel, an omitted
`BETTER_AUTH_URL` is the production domain for a production deployment and the
generated deployment hostname otherwise, read from validated platform configuration
over HTTPS, never from request headers; explicit origins take precedence. A deployment
also answers on its branch alias and production domain, so all of them are trusted for
`/api/auth`; add any hostname Vercel does not report to `BETTER_AUTH_TRUSTED_ORIGINS`. Deployment Protection and app auth are
separate. Remote configuration is unchanged; deployment and live usage remain
separate from local verification.

From the repository root, run the generated app browser checks for both modes:

```sh
pnpm --filter ai-startup build
CHAT_TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/postgres pnpm test:assistant:browser
```

Use disposable loopback Postgres and Playwright Chromium, or set
`CHAT_TEST_BROWSER` to a local Chromium executable. The suite uses a stub model.
