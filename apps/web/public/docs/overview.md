# CLI overview

Use ai-startup to create a Next.js app with authentication, Postgres, a dashboard, and an Eve assistant. Run the CLI again from your project directory to add pages, features, and connections.

## Basic usage

```bash
# Explore features and integrations
npx ai-startup list

# Create an app with the interactive wizard
npx ai-startup my-startup
cd my-startup

# Preview the Vercel setup steps
npx ai-startup setup --dry-run
```

Use the [latest Node.js LTS release](https://nodejs.org/) (24 or newer) to run the app. The wizard lets you review the project before it writes any files. Follow the [quick start](/docs/quick-start) to run your app locally.

## Commands

| Command | Description |
| --- | --- |
| [`create [directory]`](/docs/quick-start) | Create an app in a new directory |
| [`add [items...]`](/docs/add) | Extend the current app |
| [`list`](/docs/commands#list-options) | Show built-in features and integrations |
| [`setup [directory]`](/docs/setup) | Configure services or resume setup |
| [`doctor [directory]`](/docs/doctor) | Check your project and services |
| [`help [command]`](/docs/commands#command-help) | Show usage, options, and examples |
| `--version` | Print the installed CLI version |

**Release preview.** Check `npx ai-startup@latest --help` for the commands in your version. The examples for `add`, `doctor`, and `list --registry` require a release that includes them.

## Extend an existing app

Run the CLI in the directory that contains `.ai-startup.json`. Use the menu to [add a page](/docs/pages), [enable a feature](/docs/features), or [connect a service](/docs/connections).

```bash
# Open the add menu
npx ai-startup add
```

Already know what to add? Use the [command builder](/docs/add#build-a-command) to preview several changes at once.

## Coding agents

A [coding agent](/docs/agents) can use the same commands. Ask it to show the proposed files and commands before it applies any changes.

```bash
# Preview a signed-in page and GitHub integration
npx ai-startup add --pages dashboard/reports --integrations github --json
```

## Get help

Append `--help` to a command to see its options and examples.

```bash
npx ai-startup --help
npx ai-startup add --help
npx ai-startup add page --help
```
