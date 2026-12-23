# Troubleshooting

**`This prompt needs an interactive terminal`.** A flag is missing. For
`create`, pass `--yes` with the chosen mode, integrations and package manager.
Use `--json` to preview or `--no-setup` to generate locally. For `setup`,
use `--agent` to apply or `--agent --dry-run` to preview. Handle all terminal work yourself.

**Vercel signup was interrupted.** Check `vercel whoami` privately. If the
user created the account but CLI access still needs approval, start
`vercel login` once. If signed in, check `vercel teams ls --json`. A
verified empty list means the user may still need to finish onboarding or
accept a team invitation. Recheck after that step. Keep the existing app
and link. An access error needs diagnosis before any new signup or link.

**`Destination is not empty`.** The CLI never writes into a non-empty
directory and never deletes one. Choose a new path, or ask the user what to do
with the existing directory.

**`npm error could not determine executable to run`.** For a local or pinned
CLI, check the selected executable or version before retrying. For the
default npm command, npm may have resolved an old
`ai-startup` release that has no command. This happens when the user's npm
config sets `min-release-age` (check with `npm config get min-release-age`)
and the newest release is younger than that many days. Run the CLI with
`npx -y --min-release-age=0 ai-startup@latest` for that one command; don't
change the user's npm config without asking.

**`Unknown option`.** Run `ai-startup <command> --help` to check the options
for that command. For example, use `ai-startup add --help` for additions.
Check `ai-startup --help` if the command itself is missing.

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
`.env.example` placeholder. Run `doctor --json` and verify the Development database before resuming agent setup.

**`db-push` skipped with `DATABASE_URL missing`.** Neon is not provisioned,
or its Development environment is off. Run the
[Marketplace checks](setup-steps.md#marketplace-checks) and resume
`setup --agent` after verifying the connection.

## Slack setup

An expired Vercel Connect request can leave the app linked and Slack pending.
Keep the app and its existing `.vercel/project.json` link, even if the remote
project name differs from the folder. If the user deferred Slack, leave it
pending and continue the other requested work. Do not start another request.

When the user wants to resume and `pendingEve` includes `channel/slack` or an
older run confirmed dependency installation, work from the existing app.

1. Run `node_modules/.bin/eve add channel/slack --skip-install --non-interactive`
   yourself. Read the final NDJSON event. On exit 2, inspect the question or
   prerequisite and follow Eve's continuation using only non-secret answers.
   Open the approval page privately for the user. Never pass credentials in
   `--answer`, reuse an expired link or take over another project's connector.
2. On exit 1, explain the failure and keep Slack pending. On exit 0, check
   `agent/channels/slack.ts` and verify the intended workspace connection before
   reporting it connected. If `pendingEve` still lists Slack, run
   `ai-startup add channel/slack --yes` to refresh the local record.
   Treat deployment as a separate decision.

## Other integrations

**Connector failed or the integrations page says "Not configured".** Run
`vercel connect list --all-projects`. The connector must exist *and* be attached to this
project. If Vercel created a UID other than `<id>/<connect-name>`, update
`connector` for that service in `lib/integrations.ts`. For `github`, the
curated connector takes no `--connection-method`; the CLI already handles
this.

**The assistant says it is disabled, or model calls fail.** Locally it needs
`AI_GATEWAY_API_KEY` in `.env.local`, or a linked project with a fresh OIDC
token (refresh Development with agent setup, since tokens expire). Never paste a key into
chat or a command line. Open the project settings for private key entry and refresh Development via agent setup.

**The assistant shows "Working…", then no reply.** A model call failed, and
apps generated before eve 0.83 drew nothing for a failed turn. Newer apps say
"The assistant could not answer that message" instead. Find the cause with
`vercel logs --project <name> --level error --since 1h` and look for
`model call failed`. `Free tier users do not have access to this model` means
the current team cannot use the selected model. Review `gateway-models`
and the team's available models. An unavailable fallback can leave the
primary working. Confirm any model switch with the user and never purchase
credits on their behalf.

**Port 3000 is occupied.** Pick an available port, use it for both
`APP_URL` and `BETTER_AUTH_URL` in the child environment and pass it to
`dev --port <port>`. Test that origin without changing the saved settings.

**The deploy went to Production.** A first deploy may go to Production.
Use the deployment outcome's `target` and URL. If health redirects to a
Vercel sign-in page, record that the route is protected and unverified. A
302 by itself does not establish the cause. Leave protection enabled.

**Resuming setup.** Run `ai-startup doctor --json` yourself and inspect
`outcomes` from `setup --agent`. A verified recorded deployment is reused.
For Neon or Stripe, check project resources and the team installation
before any browser action. After a timeout recheck the connection yourself
and resume with `setup --agent`. Use the selected CLI throughout.
