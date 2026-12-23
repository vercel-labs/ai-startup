# Vercel setup

Configure your database, connectors, and deployment from the project directory. You can resume at any time if you skipped setup during creation.

## Basic usage

```bash
# Preview the steps
npx ai-startup setup --dry-run

# Review each command before running it
npx ai-startup setup
```

Setup can link a Vercel project, provision Neon, pull development environment variables, apply your schema, configure connectors, and deploy the app. The first deployment can go to production. Some services may incur charges.

## Your first Vercel account

If you’re signed out, choose **Create account**, **Sign in** or **Set up later**.
Vercel asks for your email and opens your browser to finish signup. Complete
verification and choose the plan that fits your project. Hobby is for personal,
non-commercial use. With an older CLI, setup opens the signup page first and
then offers to sign you in.

Setup checks that you’re signed in before linking your project. If you have
no team yet, finish onboarding or accept a team invitation in the
[Vercel dashboard](https://vercel.com/dashboard), then resume setup in the
same directory. If you created the account but the CLI session expired,
choose **Sign in**.

## Review setup

With `setup --dry-run`, choose **Preview** to browse the steps without changing files or services. Use **←** and **→** to move between steps, **Enter** to advance, **D** to toggle commands, and **Esc** to exit. Scroll long commands with **↑** and **↓**. The meter shows your position in the preview. On wider terminals, the sidebar highlights the current section.

The wizard groups the services selected for this project. Press **D** to see each step and **D** again to return to the summary. Choose **Set up later** to leave before setup starts.

Use **←** and **→** to choose **Run**, **Skip** (when available), or **Stop here**, then press **Enter**. Use **↑** and **↓** to scroll. Where the wizard offers command details, press **D** to show or hide them.

- Connections show the project, connector and access. After the wizard verifies a Marketplace connection, **Open dashboard** opens the resource in terminals that support links.
- The secrets step lists the environments that need a new auth secret. Existing values stay in place.
- Check the linked project beside the Vercel triangle before choosing **Deploy**. The first deployment may go to Production. The wizard verifies readiness before showing the deployment URL.

## Deploy on push

If you pushed your app to GitHub during [creation](quick-start.md#choose-where-to-store-your-code), accept the Git connection prompt while linking Vercel to deploy future pushes automatically. You can skip this and deploy through the CLI.

When you run setup during creation, the summary reports whether Vercel lists the same GitHub repository. If the connection is missing or unverified, check **Settings → Git** in the Vercel project. Setup can update local files after the first push. Review `git status` and commit any changes you want to keep in GitHub.

## Options

| Option | Description |
| --- | --- |
| `--dry-run` | Show the steps without applying changes |
| `--json` | Send progress to stderr and results to stdout |
| `--agent` | Run setup on a linked project and pause for [browser actions and approvals](agents.md#agent-setup-protocol) |
| `--open`, `--wait` | In agent mode, open the next Marketplace page or wait for the connection |
| `--oauth-file <path>` | Provide a private Google OAuth JSON file outside the app in agent mode |
| `--allow-deploy` | Allow deployment in agent mode, including a possible first production release |
| `--allow-live-stripe` | Allow live Stripe product and webhook changes in agent mode |
| `--verbose` | Show commands, full database output and command timings |
| `--yes` | Run steps without asking for confirmation |

Use `setup --dry-run --json` for a machine-readable preview. Without `--dry-run`, setup can make changes.

## Resume setup

Open `SETUP.md` for the remaining steps. Keep `.vercel/ai-startup/progress.json` local. It records step outcomes and resource identifiers. Repeated setup checks the previous deployment. Use your usual deployment workflow to ship later revisions. Run [diagnostics](doctor.md) to check the project before retrying.

```bash
# From the parent directory
npx ai-startup setup ./my-startup
```

## Database changes

- `npm run db:check` checks expected tables and columns. It does not compare indexes, constraints, or column types.
- The wizard runs `db:push` for development. On an empty database, supported terminals summarize new tables, indexes and foreign keys. Run `npx ai-startup setup --verbose` to see the full SQL. Review any partial changes after an interrupted schema update before retrying.
- For versioned migrations, run `npm run db:generate`, review the SQL in `drizzle/`, and run `npm run db:migrate` against the intended database branch. Baseline an existing database before adopting migrations.

## Nested projects

Use a standalone repository or track the generated app in its parent repository. For a nested app, set the Vercel Root Directory to its subdirectory.
