# Agent-led setup

The agent runs every command. The user handles browser decisions, private
input and approvals. Run `ai-startup setup --agent --dry-run` to get the
ordered steps for this app. Execution reports `done`, `already`, `waiting`,
`skipped`, `failed`, `blocked` or `stopped`. A wait is resumable and makes no
provider purchase. Check `status` even on successful process exit.

| Step | Agent action | Browser or approval |
| --- | --- | --- |
| `preflight` | Check tool availability | Ask before global installs |
| `vercel-link` | Start login, check `vercel whoami` and resolve teams with `vercel teams ls --json`. Link with the confirmed scope | Sign in or confirm an ambiguous team |
| `neon` | Open Marketplace and resume with `--wait` | Choose plan, accept terms, connect Development |
| `stripe-install` | Open Marketplace and resume with `--wait` | Choose sandbox and connect Development |
| `env-pull` | Let setup merge Development settings and preserve local secrets | None |
| `db-push` | Apply schema to a disposable Development database and verify with `db:check` | Stop on uncertain or destructive changes |
| `gateway-models` | Check primary and fallback availability | Get approval before any paid change |
| `stripe-catalog:<tier>` | Verify products and prices | Explicit approval for live changes |
| `stripe-webhook:local`, `stripe-webhook:hosted` | Verify signing secrets and hosted endpoint | Same live approval |
| `connect:<id>`, `attach:<id>` | Verify connector creation and project attachment | OAuth consent if requested |
| `env-upload` | Create missing Preview and Production auth secrets | Covered by deployment approval |
| `deploy` | Verify project, inventory, deployment URL and target | Explicit approval including possible Production |

For manual diagnostics use `vercel env ls --environment development` or
`vercel env ls --environment production`. Avoid raw `--json` on those commands
because it can include values. Setup checks names internally and accepts
`DATABASE_URL` or `APP_DATABASE_URL`. Use `doctor --json` instead of parsing
quoted connection strings. Development variables come from the linked
project, which may include other integrations. Do not assume unfamiliar
variables belong to Neon or expose their values.

**db-push.** Runs `drizzle-kit push`. It stops before statements that drop or
truncate data, and those need a person to confirm. Development databases only.

**gateway-models.** A fallback warning means the primary works but one or
more backups are unavailable. Report the affected models and review
`agent/agent.ts`. A rejected OIDC credential may need a refreshed Development
pull. Never buy credits on the user's behalf.

**stripe-catalog.** Creates the Pro ($4.99/mo) and Team ($19.99/mo) products
and prices under the lookup keys `pro_monthly` and `team_monthly`. Existing
ones are left alone. If `STRIPE_SECRET_KEY` is a live key, stop and confirm
with the user: the products would be immediately sellable.

**stripe-webhook.** Writes the `stripe listen` secret into `.env.local`. When
the app deploys, it also registers a hosted endpoint for the production URL and
pipes that endpoint's secret to Vercel. For local billing events, the agent
keeps `stripe listen --forward-to localhost:<port>/api/billing/webhook` running.

**connect:&lt;id&gt;.** Creates the connector and attaches it to the project.
OAuth-based connectors may open a browser consent screen for the user. For Google, let the user register the OAuth client and save a private
JSON file outside the repository. Resume with `--oauth-file <path>`.

**env-upload.** Mints separate auth secrets for Preview and Production and
pipes them to Vercel. The local secret is never uploaded. An environment that
already has `BETTER_AUTH_SECRET` is left alone, because replacing it signs
out every user. Rotate it only when the user asks.

**deploy.** First checks that no `.env*` file would be uploaded, then runs
`vercel deploy`. A new project's first deployment may go to Production.
The next run verifies a saved deployment instead of submitting another.
If the checkpoint is missing, verify remote state before authorizing a new release.
