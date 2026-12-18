# Commands

Run `npx ai-startup` from the parent directory to start the wizard. Inside a generated project, the same command opens the project menu.

## Command help

```bash
# List commands and global options
npx ai-startup --help

# Look up a command
npx ai-startup help add
npx ai-startup add --help

# Look up a specific task
npx ai-startup add connections --help
```

| Global option | Description |
| --- | --- |
| `-h`, `--help` | Show usage and examples |
| `-v`, `--version` | Print the installed version |
| `--verbose` | Show generation progress and command timings |

## Create options

```bash
npx ai-startup create my-startup --features blog --integrations github --dry-run
```

| Option | Description |
| --- | --- |
| `--mode <mode>` | Choose `internal` for a private workspace or `subscription` for a public product with Stripe |
| `--json --summary` | Preview file counts, skills, approvals, and setup steps |
| `--dir <path>` | Set the destination directory |
| `-n`, `--name <name>` | Set the package name |
| `--title <title>` | Set the app’s display name |
| `--package-manager <pm>` | Choose npm, pnpm, yarn, or bun. Defaults to pnpm when installed |
| `--connect-name <name>` | Set the name in Vercel Connect IDs |
| `--no-integrations` | Skip per-user integrations |
| `--git`, `--no-git` | Initialize local Git or skip Git and the GitHub prompt. Publishing requires interactive confirmation |
| `--setup`, `--no-setup` | Run or skip guided Vercel setup |

Specify a mode in scripts. With `--yes` and no mode, the CLI keeps its original defaults, which leave billing optional. An explicit feature list skips the mode question. Use `--mode subscription` to require Stripe or `--mode internal` to exclude billing and the blog.

## Create and add

Both commands accept comma-separated IDs. Repeat a selection flag to include more items. During creation, an explicit list replaces the defaults. In an existing app, `add` keeps your previous selections.

| Option | Description |
| --- | --- |
| `--features <ids>` | Include [optional features](features.md) |
| `--integrations <ids>` | Add [per-user connections](connections.md) |
| `--eve <ids>` | Install [Eve items](eve.md) |
| `--all-features` | Include every optional feature |
| `--all-integrations` | Include every built-in integration |
| `--install`, `--no-install` | Control dependency installation. Eve items require installation |
| `--dry-run` | Preview changes without writing files |
| `--json` | Print the proposed changes as JSON |
| `-y`, `--yes` | Apply without prompts |

For an existing app, use `add --dir <path>` to select the project and `add --pages <paths>` to [create pages](pages.md).

## List options

```bash
# Built-in catalog
npx ai-startup list

# Live Eve connections and extensions
npx ai-startup list --registry
```

Append `--json` to either command to get a machine-readable catalog.

## Setup and diagnostics

See [Vercel setup](setup.md) for service configuration and [Diagnostics](doctor.md) for project checks. Use `setup --dry-run --json` to preview the steps without running them.
