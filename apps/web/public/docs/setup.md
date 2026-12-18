# Vercel setup

Configure your database, connectors, and deployment from the project directory. You can resume at any time if you skipped setup during creation.

## Basic usage

```bash
# Preview the steps
npx ai-startup setup --dry-run

# Review each command before running it
npx ai-startup setup
```

Setup can link a Vercel project, provision Neon, pull development environment variables, apply your schema, configure connectors, and deploy a preview. Some services may incur charges.

## Options

| Option | Description |
| --- | --- |
| `--dry-run` | Show the steps without applying changes |
| `--json` | Send progress to stderr and results to stdout |
| `--verbose` | Show timings for external commands |
| `--yes` | Run steps without asking for confirmation |

Use `setup --dry-run --json` for a machine-readable preview. Without `--dry-run`, setup can make changes.

## Resume setup

Open `SETUP.md` for the remaining steps. Run [diagnostics](/docs/doctor) to check the project before retrying.

```bash
# From the parent directory
npx ai-startup setup ./my-startup
```
