# Connections

Let users connect their own service accounts to the assistant, or install a shared tool directly into Eve. Choose one connection method per service.

> **Release preview.** Check that `npx ai-startup@latest --help` lists `add` before using these examples.

## Basic usage

```bash
# Browse available services
npx ai-startup add connections

# Preview two per-user integrations
npx ai-startup add --integrations github,notion --dry-run
```

## Connection types

| Method | How it works |
| --- | --- |
| Vercel Connect | Each user authorizes their own account in the dashboard |
| [Eve registry](/docs/eve) | Install code and dependencies directly into the assistant. Tools can use shared credentials |

## Connect user accounts

Choose from Vercel, Notion, GitHub, and Google. Google requires your own OAuth client. New projects include Vercel, Notion, and GitHub by default.

```bash
# Add GitHub and Notion to an existing app
npx ai-startup add --integrations github,notion

# Configure the connectors
npx ai-startup setup
```

Users can then authorize their accounts at `/dashboard/integrations`.

## More services

Select **View more…** in the integration picker to search all [Eve connections and extensions](/docs/eve). These items run in the assistant and don’t appear on the integrations page.
