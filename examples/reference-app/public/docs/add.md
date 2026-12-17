# Extend your app

Add pages, features, and connections to a generated project. Run the CLI from the directory containing `.ai-startup.json` to keep your existing selections.

> **Release preview.** Check that `npx ai-startup@latest --help` lists `add` before using these examples.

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
| `add pages` | Open the [page wizard](/docs/pages) |
| `add features` | Choose [optional features](/docs/features) |
| `add connections` | Pick [integrations](/docs/connections) or browse the [Eve registry](/docs/eve) |
| `add --dir <path>` | Open the menu for another project |

## Build a command

Select the additions you want, then copy the preview command into your terminal.

```bash builder
npx ai-startup add --pages about --features blog --dry-run
```

Remove `--dry-run` to apply the changes after review. For [coding agents](/docs/agents), `--json` returns the proposed files and commands without writing.

## Existing files

The CLI preserves `.env.local` when adding built-in features. It stops if a new file already exists or a section it needs to update has custom edits. See [file conflicts](/docs/doctor#file-conflicts) for recovery steps.
