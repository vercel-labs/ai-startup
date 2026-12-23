# Agent-led setup

The agent runs every command. The user handles browser decisions, private
input and approvals. Run `ai-startup setup --agent --dry-run` to get the
ordered steps for this app. Execution reports `done`, `already`, `waiting`,
`skipped`, `failed`, `blocked` or `stopped`. A wait is resumable and makes no
provider purchase. Check `status` even on successful process exit.

| Step | Agent action | Browser or approval |
| --- | --- | --- |
| `preflight` | Check tool availability | Ask before global installs |
| `vercel-link` | Start signup or login, verify `vercel whoami`, then check `vercel teams ls --json` and link with the confirmed scope | Create an account or sign in, finish onboarding and confirm an ambiguous team |
| `neon` | Check the team plan and connect an approved free database | Resolve billing or team choices and any required terms |
| `stripe-install` | Connect a sandbox through the CLI | Only if Vercel requires consent |
| `env-pull` | Let setup merge Development settings and preserve local secrets | None |
| `db-push` | Apply schema to a disposable Development database and verify with `db:check` | Stop on uncertain or destructive changes |
| `gateway-models` | Check primary and fallback availability | Get approval before any paid change |
| `stripe-catalog:<tier>` | Verify products and prices | Explicit approval for live changes |
| `stripe-webhook:local`, `stripe-webhook:hosted` | Verify signing secrets and hosted endpoint | Same live approval |
| `connect:<id>`, `attach:<id>` | Verify connector creation and project attachment | OAuth consent if requested |
| `env-upload` | Create missing Preview and Production auth secrets | Covered by deployment approval |
| `deploy` | Verify project, inventory, deployment URL and target | Explicit approval including possible Production |

## Marketplace checks

Work from the linked app. Use the confirmed team ID as `<team>`. Apply the
same checks when resuming a partial or timed-out install.

1. Check `vercel integration list --integration <slug> --json --scope <team>`
   for this project (`neon` or `stripe`). If connected, check Development
   settings and variable names. Never provision a replacement. If absent,
   check `vercel integration list --all --integration <slug> --json --scope <team>`
   for a resource already created for this app. Verify ownership before
   connecting it. Never reuse another project's database or sandbox.
2. Check `vercel integration installations --json --scope <team>` and match
   the slug locally. The CLI's slug filter can miss an installation. Check
   `vercel integration add <slug> --help --scope <team>` for current plans
   and flags. Stop on incomplete results, uncertain writes or ambiguous
   resources until resolved. A team installation can serve many projects.
   If Neon is on a paid or unknown plan, never request a switch to Free.
   Explain the actual constraint and ask about the team or billing choice
   before proceeding. Never change teams, delete projects or incur charges
   without specific approval.
3. For approved setup with no matching resource, run the applicable command
   below. Use the Free ID reported by help only when compatible with the
   team's installation. Never guess a plan or accept terms for the user.
   For an existing verified resource use `vercel integration resource connect`
   with explicit scope and environments. Include only approved environments.
   Keep Development isolated from Production, especially for schema changes
   and tests. Vercel defaults to all environments if these flags are omitted.

   ```bash
   vercel integration add neon --scope <team> --name <project>-db --billing-plan <free-id> --environment development --non-interactive --no-env-pull --json
   vercel integration add stripe --scope <team> --name <project>-stripe --billing-plan sandbox --no-claim --environment development --non-interactive --no-env-pull --json
   ```

4. Read the result privately. Only open a browser if Vercel actually
   requires consent, sign-in or a dashboard decision. Prefer its specific
   approval flow. If consent only installs the integration, recheck and
   finish the resource connection yourself. Use `setup --agent --wait` only
   while the user is actively connecting the resource in the browser.
   `--open` opens a generic Marketplace page if needed. After a timeout
   diagnose what changed instead of reopening or repeating the wait.
5. Resume `ai-startup setup --agent` with applicable approvals. Let it
   verify Development. Confirm any required hosted connections separately
   before deployment. Never report success based only on an install receipt.

## Verification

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
