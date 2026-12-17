# Coding agents

Your coding agent can extend a generated app with the same CLI you use in the terminal. New projects include instructions in `AGENTS.md`.

> **Release preview.** Check that `npx ai-startup@latest --help` lists `add` before using these examples.

## Install the skill

```bash
npx skills add vercel-labs/ai-startup
```

## Example prompt

> Add a signed-in reports page and GitHub integration. Use the ai-startup CLI. Show me the planned file changes before applying them, then run the project’s type check.

## Preview changes

Run this from the generated project directory. The `-y` before the package name lets npx download the CLI. The `--json` flag tells `add` to print a plan without writing files.

```bash
npx -y ai-startup@latest add --pages dashboard/reports --integrations github --json
```

| Field | What to review |
| --- | --- |
| `root` | The selected project directory |
| `added` | New pages, features, integrations, and Eve items |
| `files` | Project files the CLI plans to update |
| `commands` | Installation commands to run |

## Apply the plan

After the user approves the plan, replace `--json` with `--yes` to apply it without prompts. Eve skips interactive service setup in this mode. Complete any remaining provider setup before deployment.

Keep credentials out of prompts and command arguments. For a read-only setup preview, use `setup --dry-run --json`. On its own, `setup --json` reports the results of running setup.
