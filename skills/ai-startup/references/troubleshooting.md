# Troubleshooting

**`This prompt needs an interactive terminal`.** A flag is missing. For
`create`, pass `--yes` together with `--features`, `--integrations`,
`--package-manager`, and `--no-setup`. For `setup`, pass `--yes` or
`--dry-run`.

**`Destination is not empty`.** The CLI never writes into a non-empty
directory and never deletes one. Choose a new path, or ask the user what to do
with the existing directory.

**`npm error could not determine executable to run`.** npm resolved an old
`ai-startup` release that has no command. This happens when the user's npm
config sets `min-release-age` (check with `npm config get min-release-age`)
and the newest release is younger than that many days. Run the CLI with
`npx -y --min-release-age=0 ai-startup@latest` for that one command; don't
change the user's npm config without asking.

**`Unknown option`.** Flags are strict on purpose. Check
`ai-startup --help`; the flag may only exist in a newer version, so run with
`@latest`.

**Sandbox tools fail locally with "Start Docker".** Without a running Docker
daemon, `eve dev` falls back to just-bash, which cannot close the network, so
the deny-all policy refuses to open it. Start Docker and send the message
again. Deployed apps use Vercel Sandbox and are unaffected.

**`/api/health` returns 500.** `lib/env.ts` rejected `.env.local`. Compare the
key *names* against `.env.example` (`grep -o '^[A-Z_]*=' .env.local`). Usually
`BETTER_AUTH_SECRET` is shorter than 32 characters, or a billing key does not
match its `sk_`/`whsec_` prefix.

**`/api/health/database` returns 503.** The database is unreachable or the
schema is not applied. Confirm `env-pull` wrote a real `DATABASE_URL`, not the
`.env.example` placeholder. Then run `<pm> run db:push` again.

**`db-push` skipped with `DATABASE_URL missing`.** Neon is not provisioned,
or its Development environment is off. Have the user enable it on the Neon
connection in the Vercel dashboard, then run `setup` again.

**Connector failed or the integrations page says "Not configured".** Run
`vercel connect list --all-projects`. The connector must exist *and* be attached to this
project. If Vercel created a UID other than `<id>/<connect-name>`, update
`connector` for that service in `lib/integrations.ts`. For `github`, the
curated connector takes no `--connection-method`; the CLI already handles
this.

**The assistant says it is disabled, or model calls fail.** Locally it needs
`AI_GATEWAY_API_KEY` in `.env.local`, or a linked project with a fresh OIDC
token (`vercel env pull` again, since tokens expire). Never paste a key into
chat or a command line. Ask the user to add it to `.env.local` themselves.

**The assistant shows "Working…", then no reply.** A model call failed, and
apps generated before eve 0.83 drew nothing for a failed turn. Newer apps say
"The assistant could not answer that message" instead. Find the cause with
`vercel logs --project <name> --level error --since 1h` and look for
`model call failed`. `Free tier users do not have access to this model` means
the team has never bought AI Gateway credits and `agent/agent.ts` names a model
outside the free tier. The generated defaults are on the free tier, so this
means the model was changed. The setup step `gateway-models` reports the same
thing before a deploy and offers to switch back to free-tier models or buy
credits; a card on file alone does not change the tier.

**The deploy went to Production.** That is expected for a new project's
first deployment. Later deploys are previews; promote one deliberately with
`vercel promote`.

**Re-running is unclear.** `ai-startup setup <dir> --dry-run --json` lists the
steps for this app without touching anything. `SETUP.md` has the exact
command for every step that was skipped.
