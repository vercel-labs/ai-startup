# ai-startup

[![npm version](https://img.shields.io/npm/v/ai-startup?style=flat-square&labelColor=000&color=000)](https://www.npmjs.com/package/ai-startup)
[![Apache-2.0 License](https://img.shields.io/badge/License-Apache--2.0-000?style=flat-square&labelColor=000&color=000)](#license)

Generate a subscription product or a private team workspace. Both include
authentication, a dashboard and an [Eve](https://eve.dev) assistant that can
work in the accounts your users connect.

```bash
npx ai-startup
```

Choose **A subscription product** for a website, blog, public registration
and Stripe plans. Choose **An internal workspace** for invite-only access,
shared skills and private chats. The wizard derives the package and connector
names from the folder, detects the package manager, and offers Vercel setup.
Use `--name`, `--connect-name` or `--package-manager` to override those defaults.

```bash
npx ai-startup acme --mode internal
npx ai-startup my-product --mode subscription
```

For compatibility, scripts using `--yes` without a mode keep the original
defaults, including optional billing. Explicit feature lists skip the mode
question. Each mode keeps its access and billing policy with custom selections.

## Start a team workspace

With a coding agent, ask it to set up the workspace and open your private
owner sign-up. You can complete the whole flow in chat and your browser.

For manual setup, use one installation and database per team. After setup applies the schema,
run the owner command in the generated directory against the same database
as the app. Use your selected package manager.

```bash
cd acme
pnpm run workspace:owner
pnpm run dev
```

Enter the owner's email. Open the private path printed by the command on
your workspace domain and sign up with that address. Give teammates their
own links from **Settings**. Each link expires in 48 hours, works once and
is tied to the invited address. The app does not send email. The owner can
reissue pending links, suspend access or restore members from Settings.

Open **Skills** to prepare for a meeting, write a weekly update or hand off a
project. Each skill opens a private chat with a message you can edit before
sending. You can use notes alone or work with your connected accounts.
Connections and schedules are personal. The workspace excludes Stripe,
public marketing pages and plan selection. Vercel services and models can
still incur costs. Configure a project budget in AI Gateway.

### Customize team skills

Edit `agent/instructions.md` for guidance the assistant should always follow.
For a repeatable task, copy `agent/skills/weekly-update/` to a new folder under
`agent/skills/` and edit its `SKILL.md`. For example, use this file at
`agent/skills/decision-brief/SKILL.md`.

```md
---
description: Summarize a decision and explain what would change it.
---

Ask for the decision or meeting notes if missing. Summarize the decision,
who made it and why. Link to the evidence and list open questions.
```

Review the change in Git and redeploy. The Skills page reads skill names and
descriptions directly from Eve. For teams that want to author skills in chat,
see the [optional custom skills example](https://github.com/vercel-labs/ai-startup/tree/main/examples/custom-skills).
It uses Eve's experimental extension and a private Vercel Blob store.

### Add collaboration tools

Add optional services from the project directory.

```bash
npx ai-startup add channel/slack
npx ai-startup add extension/board
```

Slack requires workspace approval. If you choose **Later**, pass `--yes` or the
Vercel Connect request expires, the CLI keeps Slack pending in
`.ai-startup.json` and continues creating the app. Choose **Retry Slack**
to retry setup immediately or use `npx ai-startup add channel/slack` later
in the same project. The CLI reuses the installed dependencies. A coding agent
can handle the retry and open the approval page for you.

Review channel permissions before deploying. Channels use separate identities
and do not inherit a member's dashboard grants or private data. Review
access to any agent-wide tools before enabling them in a shared channel.
The experimental Vercel Board extension adds shared task tools.

## Grow an existing app

From the generated project directory, run `npx ai-startup add`. Search for personal connections, channels, extensions, pages or features. Running
`npx ai-startup` with no arguments there also opens the project menu.

```bash
cd my-startup
npx ai-startup add blog github
npx ai-startup add page about dashboard/reports
npx ai-startup add --features billing --integrations notion --json
npx ai-startup list --registry
npx ai-startup add connection/linear extension/agent-browser
```

Public pages get a header link. Pages under `dashboard/` inherit the sign-in
requirement and get a sidebar link. Each starts with an editable `page.tsx`.
Use `--pages about,dashboard/reports` to combine pages with other additions.

If you removed the header, sidebar, or homepage, `add` skips the corresponding
links or pricing section and reports which routes to link manually. For example,
`npx ai-startup add blog` creates `/blog` without requiring a homepage.
When a deleted navigation component is still imported by an unchanged starter
layout, the CLI removes that reference. Check imports in custom layouts yourself.
Edits inside an existing generated section still stop the operation.

Built-in connections can authorize accounts in the dashboard without
`agent/agent.ts`. Their tools become available when you restore the agent.
Registry connections, channels and extensions require the agent. Dashboard routes require
the dashboard layout and site header. If required files are missing, the CLI
stops before writing any additions.

During creation, choose **View more…** under integrations to search
the live [Eve registry](https://eve.dev/r/registry.json). The add menu searches it directly. Type to filter,
press Space to select, Esc to clear the filter, and Enter to finish.
The first list adds dashboard rows for per-user accounts. Eve registry items
install code and dependencies directly into the agent. They can expose
shared credentials or tools to all users. Check permissions before deploying.
Use either the dashboard integration or the Eve connection for a given service.

For automation, pass `--dir <path>` from another directory. Preview additions
with `--json` or `--dry-run`, then replace that flag with `--yes` to apply.
The CLI reads `.ai-startup.json`, skips installed items, and checks for
conflicting files and edits inside generated markers before writing.
Keep your edits outside `ai-startup:begin` and `ai-startup:end` sections.
Adding built-in features leaves `.env.local` intact. Run `npx ai-startup setup`
when prompted to configure services.

Eve installs run separately after local changes. With `--yes`, Eve skips
interactive service setup. Follow the printed instructions for any remaining
credentials or authorization. If installation stops, earlier successful items
stay recorded. Review the files before retrying. Explicit previews show Eve
commands offline. The registry is checked when you browse or install.

## What you get

Every app includes:

- A Next.js and Tailwind front end with vendored shadcn/ui components.
- Neon Postgres with Drizzle.
- Better Auth email/password sessions, stored in your own database.
- An eve assistant at `/dashboard/agent` with a private **Recent chats** list.
  Reopen a conversation from the sidebar or its URL to continue on another device.
  Neon stores the title, owner, session ID and last activity time. Eve replays
  the conversation from Vercel Workflow while its session data is available.
  Tool calls show the logo of the service they use.
- An isolated sandbox for the assistant's shell and file tools, with outbound
  network access turned off.

The assistant runs on AI Gateway models that are on the free tier
(`google/gemini-2.5-flash`, falling back to `openai/gpt-5-mini`), so it answers on a new Vercel team before anyone buys
credits. Change `model` in `agent/agent.ts` to use a larger one.

You also choose from these features:

| Feature | On by default |
| --- | --- |
| Markdown blog | Yes |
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

Internal workspaces require active membership. Other apps without billing only require sign-in.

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
and Google. Stripe subscriptions are a separate billing feature.

Each one you pick is added to `lib/integrations.ts`. The integrations page lists
them, and the assistant only sees the ones the current user has connected.
Setup creates a [Vercel Connect](https://vercel.com/docs/connect) connector for
each. Google needs an OAuth client that you register with Google Cloud, so its
step asks for the client's details.

## Commands

```bash
npx ai-startup [directory]          # generate an app (the default command)
npx ai-startup add [items...]       # extend an existing app
npx ai-startup setup [directory]    # run or resume the Vercel setup
npx ai-startup doctor [directory]   # check setup without changing it
npx ai-startup list                 # show the features and integrations
npx ai-startup help [command]       # show usage, options and examples
```

| Option | What it does |
| --- | --- |
| `--mode <mode>` | Create an internal workspace or subscription product. |
| `--features <a,b,c>` | Features to include. `none` for the core only. Repeat the flag to add more. |
| `--integrations <a,b,c>` | Integrations to include. `none` for none. Defaults to `vercel`, `notion`, and `github`. |
| `--all-features`, `--all-integrations` | Include all built-in options in the selected category. |
| `--eve <items>` | Install comma-separated Eve connections, channels or extensions on create or add. Requires installation. |
| `--pages <paths>` | Scaffold public or dashboard pages with add. |
| `--package-manager <pm>` | `pnpm`, `npm`, `yarn`, or `bun`. |
| `--dry-run` | Show the plan, or the setup steps, without doing anything. |
| `--json` | Machine-readable output (see below). |
| `create --json --summary` | Compact preview with file count, skills, approvals, and ordered setup steps. |
| `setup --agent` | Run setup on a linked project, returning JSON at browser and approval steps. |
| `-y`, `--yes` | Run without prompts, using the defaults. For unattended setup with browser handoffs, use `--agent`. |

Run `npx ai-startup --help` for an overview. Use `--help` after a command
to see its options and examples. For example, `npx ai-startup add --help` and
`npx ai-startup help add` show the same guide. To see just the page examples,
run `npx ai-startup add page --help`.

### JSON output

- `list --json` prints the built-in catalog. Add `--registry` for the live Eve catalog instead.
- `add --json` prints the additions, project files, commands and warnings without applying them.
- `--json` on generate prints the plan and writes nothing.
- `setup --json` prints progress on stderr and each step's result on stdout. Use `setup --dry-run --json` for a preview.
- `doctor --json` prints the result of each diagnostic and exits with code 1 if a required check fails.

## Recovering a setup

From the generated app, run `npx ai-startup doctor` to check the toolchain,
project link, Git root, local settings, database schema and any recorded
deployment. It contacts the linked services and runs the app's read-only
database check. Only run it in a project you trust. Use `doctor --fix` in
a terminal to review individual repairs. It can install dependencies, sign
in, refresh Development settings, or allow a retry after you confirm that
a previous operation did not complete. It never applies SQL or deploys.

Run `npx ai-startup setup` to continue. Add `--verbose` for process timings
and exit codes. The wizard stores step statuses and resource identifiers in
`.vercel/ai-startup/progress.json` and allows one setup process per app.
Keep this file local. Repeated setup verifies the previous deployment. To
ship a new revision, use your normal deployment workflow.

For a nested project, choose a standalone repository or track the app in
the parent and set its Vercel Root Directory to the app's subdirectory.
The first deployment may go to Production.

### Database changes

- `npm run db:check` checks for expected tables and columns. It does not
  compare indexes, constraints or column types.
- The wizard uses `db:push` for development. It retries transient connection
  failures before SQL and stops on an interrupted schema change. Review
  partial changes before continuing interactively.
- For versioned migrations, run `npm run db:generate`, review the SQL under
  `drizzle/`, then use `npm run db:migrate` against the intended branch.
  Baseline existing databases before adopting migrations. These commands
  use the selected development connection unless explicitly configured.

## Coding agents

The repository includes an agent skill, `skills/ai-startup`, that teaches a
coding agent such as Claude Code, Cursor, or Codex to use this CLI. It picks
features, generates the app, runs every command and verifies the result. You handle browser sign-in, provider decisions and approvals. Install it with the [skills CLI](https://skills.sh):

```bash
npx skills add vercel-labs/ai-startup
```

Then ask your agent to "set up a new AI startup with ai-startup".

### Agent setup protocol

Start with `create --json --summary`. After approval, generate with
`--yes --no-setup` and link to the confirmed team. Run `setup --agent`.
A successful process exit can mean setup paused. Read the JSON status.

- `needs_agent` asks the agent to resolve a prerequisite.
- `waiting_for_user` includes the step and action. Run `setup --agent --open --wait` to launch the Marketplace page and wait for a connection. This polls
  Development for up to five minutes and can be resumed. No Marketplace
  install or terms acceptance runs in agent mode. For Google, pass the path
  to the user's private OAuth JSON outside the app with `--oauth-file`.
- Pass `--allow-deploy` only after approval covering a possible Production
  deploy. Live Stripe changes require separate approval and `--allow-live-stripe`.
- `failed` calls for diagnostics. `complete` reports setup outcomes, including
  model warnings and the verified deployment target when available. Check
  application health and owner activation separately.

On the owner's desktop, `owner --email <address> --origin <url> --json`
runs the workspace invitation script against the configured database.
Choose a running local origin or verified linked deployment using that
same database. The CLI opens sign-up via a temporary private HTML file and
removes it after launch. The invitation never appears in the command line or
agent output. The browser handoff does not verify account activation.

## What it does and doesn't do

Built-in templates work offline. Dependency installation, the live Eve registry
and provider setup require a network connection.

Interactive setup asks before provisioning and deployment. The `--yes` flag
accepts setup actions without prompts.

- When a lookup fails, setup stops before creating another resource. Use
  `doctor` and resume after verifying the connection.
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
