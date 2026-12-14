# Setup steps

The order `ai-startup setup` runs them in, by the `id` it reports in
`setup --json`. **Who** is who can complete the step: *you* (the agent, from a
shell), *user* (needs a person at a browser or holding a secret), or *either*.

Steps marked *re-run safe* report `already` when their result exists, so
`setup --yes` can be run again after fixing something.

| id | When | Who | Re-run safe | How to confirm it is done |
| --- | --- | --- | --- | --- |
| `preflight` | always | either | yes | `vercel --version` |
| `vercel-link` | always | you, after the user has signed in | yes | `.vercel/project.json` exists |
| `neon` | always | user | yes | `vercel env ls development` lists `DATABASE_URL` |
| `stripe-install` | `billing` | user | yes | `vercel env ls development` lists `STRIPE_SECRET_KEY` |
| `env-pull` | always | you | yes | `grep -c '^DATABASE_URL=postgres' .env.local` is 1 and the value is not the `.env.example` placeholder |
| `db-push` | always | you | yes | `GET /api/health/database` returns 200 while the dev server runs |
| `gateway-models` | always | you; user to buy credits | yes | the outcome is `done` |
| `stripe-catalog` (may report per tier as `stripe-catalog:pro`, `stripe-catalog:team`) | `billing` | you | yes | `stripe prices list --lookup-keys pro_monthly` returns a price |
| `stripe-webhook` (may report as `stripe-webhook:local`, `stripe-webhook:hosted`) | `billing` | you | yes | `grep -c '^STRIPE_WEBHOOK_SECRET=whsec_' .env.local` is 1, and it is not the `whsec_...` placeholder |
| `connect:<id>` | per integration | you; user for `google` | yes | `vercel connect list --all-projects` shows `<id>/<connect-name>` attached to the project |
| `env-upload` | `deploy` | you | yes | `vercel env ls production` lists `BETTER_AUTH_SECRET` |
| `deploy` | `deploy` | you, with the user's agreement | **no** | the outcome's `detail` is the deployment URL |

## Notes per step

**preflight.** The walkthrough installs the Vercel CLI globally if it is
missing. That is the only change it makes outside the project, so ask first.

**vercel-link.** Without a signed-in CLI, `setup --yes` records this as
`skipped` with detail `not signed in` and skips every Vercel step after it.
Have the user run `vercel login`. Then link with
`vercel link --yes --project <name> --scope <team>` so the walkthrough finds
the existing link instead of prompting.

**neon / stripe-install.** `vercel install` opens the Vercel Marketplace flow,
where a person accepts the provider's terms and picks a plan. For Neon, they
must also enable the **Development** environment on the connection, or
`env-pull` writes no database URL. Do not run these yourself.

**env-pull.** Overwrites `.env.local` from Vercel's Development environment
while keeping the local-only keys (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`,
`STRIPE_WEBHOOK_SECRET`). It never prints values.

**db-push.** Runs `drizzle-kit push`. It stops before statements that drop or
truncate data, and those need a person to confirm. Development databases only.

**gateway-models.** Asks AI Gateway, with the key or OIDC token in
`.env.local`, whether the team can use the models in `agent/agent.ts`. It
charges nothing and asks nothing. `failed` with `model not available` means
the assistant fails every message once deployed, although the build and deploy
succeed. The generated defaults are on AI Gateway's free tier, so this means
`agent/agent.ts` now names a model the team's plan does not cover. Tell the user
plainly: switching back to free-tier models or buying AI Gateway credits fixes
it, and a card on file alone does not. Never buy credits yourself; both fixes
are the user's call. `skipped` with `credential rejected`
means the pulled OIDC token expired; re-run `env-pull`.

**stripe-catalog.** Creates the Pro ($4.99/mo) and Team ($19.99/mo) products
and prices under the lookup keys `pro_monthly` and `team_monthly`. Existing
ones are left alone. If `STRIPE_SECRET_KEY` is a live key, stop and confirm
with the user: the products would be immediately sellable.

**stripe-webhook.** Writes the `stripe listen` secret into `.env.local`. When
the app deploys, it also registers a hosted endpoint for the production URL and
pipes that endpoint's secret to Vercel. For local billing events, the user
keeps `stripe listen --forward-to localhost:3000/api/billing/webhook` running.

**connect:&lt;id&gt;.** Creates the connector and attaches it to the project.
OAuth-based connectors may open a browser consent screen for the user. Under
`--yes`, `google` is skipped with detail `needs input`, because it needs an
OAuth client file. Either the user runs the interactive walkthrough for it, or runs the command recorded
in `SETUP.md`, which passes the file with `--data @<file>`. Keep that file out
of the repository.

**env-upload.** Mints separate auth secrets for Preview and Production and
pipes them to Vercel. The local secret is never uploaded. An environment that
already has `BETTER_AUTH_SECRET` is left alone, because replacing it signs
out every user. Rotate it only when the user asks.

**deploy.** First checks that no `.env*` file would be uploaded, then runs
`vercel deploy`. A new project's first deployment becomes Production, and
every later run of `setup` with the `deploy` feature deploys again. Once the
app is deployed, run later setup passes with `--dry-run` or confirm with the
user first.
