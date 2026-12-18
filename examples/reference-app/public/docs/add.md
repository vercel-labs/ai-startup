# Extend your app

Add pages, features, and connections to a generated project. Run the CLI from the directory containing `.ai-startup.json` to keep your existing selections.

## Basic usage

```bash
# Open the add menu
npx ai-startup add

# Preview a public page and a signed-in page
npx ai-startup add page about dashboard/reports --dry-run
```

Choose **Connections and extensions**, **Page**, or **Features**. Review the proposed changes and confirm. Items already recorded in the project are skipped.

## Commands

| Command | Description |
| --- | --- |
| `add pages` | Open the [page wizard](pages.md) |
| `add features` | Choose [optional features](features.md) |
| `add connections` | Pick [integrations](connections.md) or browse the [Eve registry](eve.md) |
| `add --dir <path>` | Open the menu for another project |

## Build a command

Preview several additions together. On the docs site, select the items you want to build the command.

```bash builder
npx ai-startup add --pages about --features blog --dry-run
```

Remove `--dry-run` to apply the changes after review. For [coding agents](agents.md), `--json` returns the proposed files and commands without writing.

## Existing files

The CLI preserves `.env.local` when adding built-in features. It stops if a new file already exists or a section it needs to update has custom edits. See [file conflicts](doctor.md#file-conflicts) for recovery steps.

If you removed the header, sidebar, or homepage, the CLI reports which routes to link manually. Dashboard routes still require the dashboard layout and site header. Keep custom edits outside the generated markers.

Eve installs run after local changes. With `--yes`, Eve skips interactive service setup. Complete the remaining setup steps before deploying. If an install stops, review the files and recorded items before retrying.
