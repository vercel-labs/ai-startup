# ai-startup

[![npm version](https://img.shields.io/npm/v/ai-startup?style=flat-square&labelColor=000&color=000)](https://www.npmjs.com/package/ai-startup)
[![Apache-2.0 License](https://img.shields.io/badge/License-Apache--2.0-000?style=flat-square&labelColor=000&color=000)](#license)

Generate a deployable AI-native startup: a marketing site, email/password
authentication, a dashboard, and an [eve](https://eve.dev) assistant that can
work in the accounts your users connect.

```bash
npx ai-startup
```

The CLI asks what to build, writes the project, and then walks you through
Vercel setup one command at a time. It links the project, provisions Postgres,
pulls environment variables, creates the connectors your integrations need,
sets up Stripe if you chose billing, and deploys a preview. You don't copy any
keys by hand: credentials come from Vercel and the Marketplace integrations.

## What you get

Every app includes:

- A Next.js and Tailwind front end with vendored shadcn/ui components.
- Neon Postgres with Drizzle.
- Better Auth email/password sessions, stored in your own database.
- An eve assistant at `/dashboard/agent`, scoped to the signed-in user.
- An isolated sandbox for the assistant's shell and file tools, with outbound
  network access turned off.

The assistant runs on AI Gateway models that are on the free tier
(`google/gemini-2.5-flash`, falling back to `openai/gpt-5-mini`), so it answers on a new Vercel team before anyone buys
credits. Change `model` in `agent/agent.ts` to use a larger one.

You also choose from these features:

| Feature | On by default |
| --- | --- |
| Markdown blog | Yes |
| Example dashboard screen | Yes |
| Vercel Web Analytics | Yes |
| Vercel Speed Insights | Yes |
| BotID on the auth endpoints | Yes |
| Deploy to Vercel | Yes |
| Stripe subscriptions | No |

Run `npx ai-startup list` to see the current set.

## Billing

Selecting **Stripe subscriptions** adds three plans, each with a monthly quota
of assistant tokens set in `lib/billing/plans.ts`:

| Plan | Price |
| --- | --- |
| Free | $0 |
| Pro | $4.99/month |
| Team | $19.99/month |

- **Paywall:** a signed-in user without a plan is sent to `/plans` before the
  dashboard. Choosing Free counts as a plan.
- **Metering:** an eve hook records every model call, compaction summary, and
  retry against the user, and stops a reply partway once it uses up the
  month's quota. New messages are refused until the month resets or the user
  upgrades.
- **`/dashboard/billing`:** shows the current plan, this month's usage, plan
  changes, and the Stripe customer portal.

Without this feature, the dashboard only requires sign-in.

Setup adds these steps for billing:

1. `vercel install stripe` installs the Marketplace integration, which creates a
   Stripe sandbox and stores `STRIPE_SECRET_KEY` on the project.
2. The Stripe CLI creates the Pro and Team products and their monthly prices,
   under the lookup keys the app looks up at runtime.
3. The webhook secrets: the local `stripe listen` secret goes into `.env.local`,
   and a hosted endpoint for your production URL has its secret sent straight to
   Vercel.

Each command is shown before it runs, and the key never appears in a command
line.

## Integrations

Integrations let a signed-in user connect their own accounts, so the assistant
can act in them on that person's behalf. Available: Vercel, Notion, GitHub,
Google, and Stripe.

Each one you pick is added to `lib/integrations.ts`. The integrations page lists
them, and the assistant only sees the ones the current user has connected.
Setup creates a [Vercel Connect](https://vercel.com/docs/connect) connector for
each. Google needs an OAuth client that you register with Google Cloud, so its
step asks for the client's details.

## Commands

```bash
npx ai-startup [directory]          # generate an app (the default command)
npx ai-startup setup [directory]    # run or resume the Vercel setup
npx ai-startup list                 # show the features and integrations
```

| Option | What it does |
| --- | --- |
| `--features <a,b,c>` | Features to include. `none` for the core only. Repeat the flag to add more. |
| `--integrations <a,b,c>` | Integrations to include. `none` for none. Defaults to `vercel`, `notion`, and `github`. |
| `--all-features`, `--all-integrations` | Include everything. |
| `--package-manager <pm>` | `pnpm`, `npm`, `yarn`, or `bun`. |
| `--dry-run` | Show the plan, or the setup steps, without doing anything. |
| `--json` | Machine-readable output (see below). |
| `-y`, `--yes` | Run without prompts, using the defaults. Without a terminal, generate and setup refuse to run unless you pass `--yes` (or `--dry-run`). |

`npx ai-startup --help` lists every option.

`--json` works with every command:

- `list --json` prints the catalog.
- `--json` on generate prints the plan and writes nothing.
- `setup --json` prints progress on stderr and each step's result on stdout.

## Coding agents

The repository includes an agent skill, `skills/ai-startup`, that teaches a
coding agent such as Claude Code, Cursor, or Codex to use this CLI. It picks
features, generates the app, splits setup between itself and you, and checks
the result. Install it with the [skills CLI](https://skills.sh):

```bash
npx skills add vercel-labs/ai-startup --skill ai-startup
```

Then ask your agent to "set up a new AI startup with ai-startup".

## What it does and doesn't do

Generating an app works offline. It writes files, installs dependencies, and
initializes a git repository, and nothing else.

Setup never provisions, deploys, or charges anything until it has shown you the
exact command and you've accepted it:

- Every step can be skipped and run again later. A re-run checks what already
  exists instead of creating a second copy.
- Secrets are generated into `.env.local` with `0600` permissions. They're never
  printed or uploaded; deployment secrets are created separately and sent
  straight to Vercel.
- Buying AI Gateway credits is only offered if the team can't use the
  assistant's models. It asks you for the amount, and you approve the charge.

Anything you skip is listed in `SETUP.md` with the command that would have run,
so you can finish by hand or run `npx ai-startup setup` again.

## Requirements

- **Node.js:** 22.13 or later to run the CLI, and 24 for the generated app.
- **Vercel CLI:** setup needs the [Vercel CLI](https://vercel.com/docs/cli)
  and offers to install it.
- **Stripe CLI:** setup needs the [Stripe CLI](https://docs.stripe.com/cli) if
  you chose billing, and offers to install it.

Generating an app needs neither CLI.

## License

[Apache-2.0](https://github.com/vercel-labs/ai-startup/blob/main/LICENSE)
