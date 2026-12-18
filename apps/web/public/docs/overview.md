# CLI overview

Create a private workspace or a subscription product with authentication, Postgres, a dashboard, and an Eve assistant. Run the CLI again from your project directory to add pages, features, and connections.

## Basic usage

Choose an [internal workspace](workspaces.md) for your team or a [subscription product](features.md#enable-billing) for paying customers.

```bash
# Explore features and integrations
npx ai-startup list

# Create an app with the interactive wizard
npx ai-startup my-startup
cd my-startup

# Preview the Vercel setup steps
npx ai-startup setup --dry-run
```

Use the [latest Node.js LTS release](https://nodejs.org/) (24 or newer) to run the app. The wizard lets you review the project before it writes any files. Follow the [quick start](quick-start.md) to run your app locally.

## Commands

| Command | Description |
| --- | --- |
| [`create [directory]`](quick-start.md) | Create an app in a new directory |
| [`add [items...]`](add.md) | Extend the current app |
| [`list`](commands.md#list-options) | Show built-in features and integrations |
| [`setup [directory]`](setup.md) | Configure services or resume setup |
| [`doctor [directory]`](doctor.md) | Check your project and services |
| [`owner [directory]`](workspaces.md#invite-the-owner) | Open private owner sign-up for an internal workspace |
| [`help [command]`](commands.md#command-help) | Show usage, options, and examples |
| `--version` | Print the installed CLI version |

## Extend an existing app

Run the CLI in the directory that contains `.ai-startup.json`. Use the menu to [add a page](pages.md), [enable a feature](features.md), or [connect a service](connections.md).

```bash
# Open the add menu
npx ai-startup add
```

Already know what to add? Use the [command builder](add.md#build-a-command) to preview several changes at once.

## Coding agents

A [coding agent](agents.md) can use the same commands. Ask it to show the proposed files and commands before it applies any changes.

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
