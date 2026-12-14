---
name: ai-startup
description: >-
  Generates and sets up an AI-native startup app with the ai-startup CLI
  (npx ai-startup): Next.js marketing site, Better Auth
  email/password auth, Neon Postgres + Drizzle, a dashboard, an eve assistant
  with a sandbox, optional Stripe subscriptions, and Vercel Connect
  integrations (Vercel, Notion, GitHub, Google, Stripe),
  then links, provisions, and deploys it on Vercel. Use when the user asks to
  create, scaffold, or start an AI startup, SaaS starter, or AI app with auth,
  a dashboard, and an agent, mentions ai-startup, or wants to finish setup of
  an app that has an .ai-startup.json file.
---

# ai-startup

The CLI writes a complete app offline, then a setup walkthrough links it to
Vercel, provisions Postgres, creates connectors, and deploys. You can run
generation end to end. Setup has steps only a person can do (signing in,
accepting provider terms in a browser, supplying OAuth client secrets), so you
split the work with the user instead of pushing through those prompts.

Always invoke the CLI as `npx -y ai-startup@latest`
(shown below as `ai-startup`). Every run must be non-interactive: pass
explicit flags; a prompt without a terminal fails.

Copy this checklist and keep it updated:

```
- [ ] 1. Choose features and integrations
- [ ] 2. Preview the plan
- [ ] 3. Generate
- [ ] 4. Check prerequisites
- [ ] 5. Setup: the user's part
- [ ] 6. Setup: your part
- [ ] 7. Verify
- [ ] 8. Report
```

If the directory already has `.ai-startup.json`, the app exists: skip to step 4.

## 1. Choose features and integrations

Read [references/catalog.md](references/catalog.md) for the valid ids and
defaults, or run `ai-startup list --json` for the live catalog. Ask only what
the request leaves open, in one batch:

- Directory and project name (lowercase letters, digits, dashes).
- Stripe subscriptions (`billing`)? Off by default. Turns the dashboard into
  a paywall with Free/Pro/Team plans.
- Which integrations the assistant should support. Default to none if the
  user has no preference. `google` needs an OAuth client the user registers
  themselves; say so before selecting it.
- Package manager. Default to `pnpm` if installed.

`--features` replaces the defaults rather than adding to them, so pass the
complete list: the defaults plus anything added, minus anything removed.
Leaving out `deploy` drops the deploy steps from setup.

## 2. Preview the plan

```bash
ai-startup <dir> --name <name> --features <ids> --integrations <ids|none> \
  --package-manager <pm> --json > /tmp/ai-startup-plan.json
```

`--json` implies a dry run: nothing is written. The plan lists every file, so
read only `features`, `addedByDependency`, `connections`, and the length of
`files`, and summarize those for the user. Get a yes before writing. Exit code
1 with empty output means `<dir>` exists and is not empty.

## 3. Generate

```bash
ai-startup <dir> --yes --name <name> --features <ids> \
  --integrations <ids|none> --package-manager <pm> --git --no-setup
```

This writes the files, generates `BETTER_AUTH_SECRET` into a git-ignored
`.env.local`, installs dependencies, and runs `git init` (skipped inside an
existing repository). `--no-setup` is deliberate: setup comes next, split
between you and the user. If install fails, the source is still fine; run the
package manager's install in `<dir>` and read the error.

## 4. Check prerequisites

Run these yourself:

- `vercel --version`. If missing, ask before installing globally
  (`npm i -g vercel`).
- `vercel whoami`. If not signed in, the user must run `vercel login`
  themselves. You cannot sign in for them.
- With `billing`: `stripe --version`. If missing, ask before installing
  (see https://docs.stripe.com/stripe-cli).
- `ai-startup setup <dir> --dry-run --json`: the ordered list of steps
  for this app. [references/setup-steps.md](references/setup-steps.md) says
  who can do each one and how to check it.

Ask which Vercel team (scope) the project belongs to. Never guess it.

## 5. Setup: the user's part

Offer the user two ways to do this:

**A. The user runs the whole walkthrough (simplest).** Ask them to run
`npx ai-startup setup <dir>` in their own terminal. It
shows every command before running it, and every step can be skipped. Wait
until they are done, then go to step 7.

**B. You drive, and the user only does the browser steps.** First link the
project yourself (this needs no browser):

```bash
cd <dir> && vercel link --yes --project <name> --scope <team>
```

Then ask the user to run, in their own terminal from `<dir>`, only the steps
that need a person:

- `vercel install neon --name <name> --scope <team>`: accept the terms, pick
  a plan, and enable the **Development** environment on the connection.
- With `billing`: `vercel install stripe --name <name> --no-env-pull --scope <team>`.
- With `google`: register the OAuth client and save its
  `clientId`/`clientSecret` as a JSON file outside the repo. This connector is
  created in the walkthrough, so path A suits it better.

Confirm the user's steps landed before continuing. `vercel env ls development`
lists `DATABASE_URL` (and `STRIPE_SECRET_KEY` with billing). It shows names
only, never values.

## 6. Setup: your part (path B)

Tell the user what will happen, then run:

```bash
ai-startup setup <dir> --yes --json > /tmp/ai-startup-setup.json
```

Narration goes to stderr; stdout is a JSON report of
`{ ok, outcomes: [{ id, title, status, detail? }] }`. Steps that are already
done report `already`, so re-running it is safe, with one exception: **every
run with `deploy` creates a new deployment, and a new project's first
deployment becomes Production.** Get the user's agreement before the first
run, and say this plainly. Connector creation can open a browser consent
screen for the user to approve.

For each outcome that is `skipped` or `failed`, look up the step in
[references/setup-steps.md](references/setup-steps.md), resolve it (usually by
asking the user to do something), and re-run. `SETUP.md` in the app lists the
exact commands for anything skipped.

## 7. Verify

From `<dir>`:

1. `<pm> run typecheck`, then `<pm> test`.
2. Start `<pm> run dev` in the background and wait for `localhost:3000`.
3. Check these routes:
   - `GET /api/health` returns `{"status":"ok"}`. If it fails, the environment schema rejected `.env.local`.
   - `GET /api/health/database` succeeds once the database is real and the schema is pushed.
   - `/` renders the landing page.
   - `/dashboard` redirects to sign-in when signed out.
4. With a browser tool, sign up at `/sign-up` with a throwaway email and
   confirm the dashboard loads. With `billing`, `/plans` comes first.
5. The assistant at `/dashboard/agent` needs `AI_GATEWAY_API_KEY` in
   `.env.local` or a linked project's OIDC token (pulled by `vercel env pull`).
   The generated models are on AI Gateway's free tier, so a test message costs
   nothing on a team without credits. If the user changed `model` or the team
   has bought credits, model calls are billed; ask before sending one.
6. Stop the dev server.

If something fails, check [references/troubleshooting.md](references/troubleshooting.md).

## 8. Report

Tell the user:

- what was generated and where
- each setup step's status
- what is still theirs to do, quoting `SETUP.md`
- the preview URL, if one was deployed

Then point them to where to customize:

- `agent/instructions.md`: the assistant's behavior.
- `agent/agent.ts`: model and limits. The $10 per-session cost cap pauses a session; it is not a guaranteed spending limit.
- `lib/integrations.ts`: the integration catalog.
- `app/(marketing)`: the landing page.
- `_posts/`: blog posts (placeholders to replace).
- `lib/billing/plans.ts`: plans and token quotas.

## Rules

- Never print, `cat`, echo, or commit `.env.local` or any secret. Check for a
  key with `grep -c '^KEY=' .env.local`, never by reading the value.
- Never put a secret in a command's arguments. The CLI pipes secrets on
  purpose.
- Never accept provider terms, choose a paid plan, or import a live Stripe
  account on the user's behalf.
- Use a development database only. `db:push` changes the schema directly; never point it at production.
- Do not "simplify" the generated app by removing protections:
  - auth checks
  - ownership checks
  - origin checks
  - usage limits
  - BotID
  - the sandbox's deny-all egress
- Do not edit `.ai-startup.json` by hand. Setup reads it to decide which
  steps apply.
