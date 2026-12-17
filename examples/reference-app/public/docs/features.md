# Features

Add optional features to your existing project. The picker shows what’s still available and previews each feature before you select it.

> **Release preview.** Check that `npx ai-startup@latest --help` lists `add` before using these examples.

## Basic usage

```bash
# Open the feature picker
npx ai-startup add features

# Preview two features by ID
npx ai-startup add --features blog,analytics --dry-run
```

## Feature IDs

| ID | Description |
| --- | --- |
| `blog` | Publish Markdown posts at `/blog` |
| `analytics` | Track visits with Vercel Web Analytics |
| `speed-insights` | Measure Core Web Vitals |
| `bot-protection` | Add BotID checks to authentication endpoints |
| `billing` | Offer Stripe subscriptions |
| `deploy` | Include deployment in guided setup |

Use `npx ai-startup list` to check the defaults in your version.

## Add a blog

```bash
npx ai-startup add blog
```

Write posts in `_posts/` and open `/blog` in your app.

## Enable billing

Billing requires Stripe. Users choose a plan before entering the dashboard. Run [setup](/docs/setup) to configure the new service after adding the feature.

```bash
npx ai-startup add billing
npx ai-startup setup
```
