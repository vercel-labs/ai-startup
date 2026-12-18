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
| `--verbose` | Show timings for external commands |
| `--yes` | Run steps without asking for confirmation |

Use `setup --dry-run --json` for a machine-readable preview. Without `--dry-run`, setup can make changes.

## Resume setup

Open `SETUP.md` for the remaining steps. Keep `.vercel/ai-startup/progress.json` local. It records step outcomes and resource identifiers. Repeated setup checks the previous deployment. Use your usual deployment workflow to ship later revisions. Run [diagnostics](doctor.md) to check the project before retrying.

```bash
# From the parent directory
npx ai-startup setup ./my-startup
```
