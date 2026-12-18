# ai-startup

Build a Next.js app with an AI assistant that works with each user's connected accounts.
Invite your team to a private workspace or sell subscriptions with Stripe.

[![Vercel Labs Experiment](https://img.shields.io/badge/LABS-EXPERIMENT-0a0a0a.svg?style=for-the-badge&logo=Vercel&labelColor=000000)](https://vercel.com/labs#active-experiments)
[![npm version](https://img.shields.io/npm/v/ai-startup.svg?style=for-the-badge&labelColor=000000)](https://www.npmjs.com/package/ai-startup)
[![Apache-2.0 license](https://img.shields.io/github/license/vercel-labs/ai-startup.svg?style=for-the-badge&labelColor=000000)](https://github.com/vercel-labs/ai-startup/blob/main/LICENSE)
[![Monthly npm downloads](https://img.shields.io/npm/dm/ai-startup.svg?style=for-the-badge&labelColor=000000&label=downloads)](https://www.npmjs.com/package/ai-startup)
[![ai-startup on skills.sh](https://img.shields.io/badge/skills.sh-Install-0a0a0a.svg?style=for-the-badge&labelColor=000000)](https://skills.sh/vercel-labs/ai-startup/ai-startup)

## Quick start

Use [Node.js](https://nodejs.org/) 24 or newer to run the generated app. From the directory where you keep your projects, run the wizard.

```bash
npx ai-startup
```

Choose a mode, name the project, and pick integrations. Review the plan before
the wizard writes files. The wizard prefers pnpm when installed, even when
launched with `npx`. To use npm explicitly, run `npx ai-startup --package-manager npm`.

For a new Git project, keep your code local or use [GitHub CLI](https://cli.github.com/)
to create a repository or push to an empty one. New repositories default to
private. The wizard asks before creating a repository or pushing your code.

Set up Vercel now or run `npx ai-startup setup` inside your project later.
During setup, you can connect your repository for automatic deployments.

![The CLI creates an invite-only workspace with three integrations. The generated Skills page shows meeting prep, project handoff, and weekly update.](docs/ai-startup.gif)

## Choose what to build

| | Internal workspace | Subscription product |
| --- | --- | --- |
| Access | Invite only | Public sign-up |
| Assistant | Private chats and schedules | Private chats and schedules |
| Connected accounts | Per user | Per user |
| Shared team skills | Meeting prep, handoffs, weekly updates | — |
| Website and blog | — | Included by default |
| Billing | — | Stripe plans and monthly usage limits |

Pick a mode up front to skip the first question.

```bash
# Invite your team
npx ai-startup acme --mode internal

# Sell access to your assistant
npx ai-startup my-product --mode subscription
```

To see what the CLI would create without writing files or provisioning services,
preview a project with the connections you want.

```bash
npx ai-startup demo --mode internal --integrations github,notion --dry-run
```

## What's included

- **App** — Next.js, Tailwind CSS, and editable shadcn/ui components.
- **Accounts** — Better Auth and Neon Postgres with Drizzle.
- **Assistant** — [Eve](https://eve.dev) with chat history, scheduled tasks, web search, and an isolated sandbox.
- **Connections** — GitHub, Notion, and Vercel are available by default. Each user connects their own accounts. Google requires an OAuth client.

## Open your app

After setup, start the development server in your project directory. For an
internal workspace, run `npm run workspace:owner` first. Enter your email and
use the private path it prints to sign up once the server starts.

```bash
npm run dev
```

Open the URL printed by the server. Connect GitHub in **Integrations** and
ask the assistant which pull requests need review. You can also schedule a
weekly summary in chat.

The first Vercel deployment can go to production. Review the setup steps
before approving them. Some services may incur charges.

## Coding agents

Install the [ai-startup skill](https://skills.sh/vercel-labs/ai-startup/ai-startup) for Codex, Claude Code, Cursor, or another compatible agent.

```bash
npx skills add vercel-labs/ai-startup
```

> Create a private workspace called Acme with GitHub and Notion. Show me the
> plan before writing files. Ask me before deploying to Vercel.

The agent runs the commands. You sign in to services and approve provider requests in your browser.

## Extend your app

From the generated project, preview a signed-in reports page. Remove
`--dry-run` to create the page and add it to the dashboard sidebar.

```bash
npx ai-startup add page dashboard/reports --dry-run
```

Edit the new page in `app/dashboard/reports/page.tsx`. Change how the
assistant responds in `agent/instructions.md`.

## Commands

| Command | Purpose |
| --- | --- |
| `npx ai-startup [directory]` | Create an app or open the menu in a generated project |
| `npx ai-startup add` | Add pages, features, or connections |
| `npx ai-startup list` | List built-in features and integrations |
| `npx ai-startup list --registry` | Browse Eve connections, channels, and extensions |
| `npx ai-startup setup` | Configure services or resume setup |
| `npx ai-startup doctor` | Check the project, database, and deployment |
| `npx ai-startup help add` | Show options and examples for a command |

## Documentation

- [Quick start](examples/reference-app/public/docs/quick-start.md) and [command reference](examples/reference-app/public/docs/commands.md)
- [Workspace setup and team skills](examples/reference-app/public/docs/workspaces.md)
- [Stripe subscriptions and usage limits](examples/reference-app/public/docs/features.md#enable-billing)
- [Vercel setup and database migrations](examples/reference-app/public/docs/setup.md) and [troubleshooting](examples/reference-app/public/docs/doctor.md)
- [Adding pages and features](examples/reference-app/public/docs/add.md), [personal connections](examples/reference-app/public/docs/connections.md), and [Eve extensions](examples/reference-app/public/docs/eve.md)
- [Coding agent setup](examples/reference-app/public/docs/agents.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local development, template
generation, tests, and releases. The [reference app](examples/reference-app)
supplies the shared code for generated projects.

## License

[Apache-2.0](https://github.com/vercel-labs/ai-startup/blob/main/LICENSE)
