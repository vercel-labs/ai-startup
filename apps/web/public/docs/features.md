# Features

Add optional features to your existing project. Internal workspaces exclude the blog and billing. The picker shows what’s still available and previews each feature before you select it.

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

Subscription mode includes Stripe billing. If you generated an app without choosing a mode, you can add billing later. Users choose a plan before entering the dashboard. Run [setup](setup.md) to configure the new service after adding the feature.

```bash
npx ai-startup add billing
npx ai-startup setup
```

The starter includes three monthly plans. Edit prices and quotas in `lib/billing/plans.ts` and keep the paid plans in sync with Stripe.

| Plan | Monthly price | Monthly tokens |
| --- | --- | --- |
| Free | $0 | 50,000 |
| Pro | $4.99 | 500,000 |
| Team | $19.99 | 3,000,000 |

The assistant counts model calls, retries, and conversation summaries toward each user's quota. When a user reaches the limit, the current reply can stop midstream. The user can upgrade or wait for the next month. Open `/dashboard/billing` to check usage, switch plans, or visit the Stripe customer portal.

## Stripe setup

Setup offers to install the Stripe Marketplace integration and configure a sandbox. The Stripe CLI creates the paid products and prices. Setup stores the local webhook secret from `stripe listen` in `.env.local` and sends the hosted endpoint secret to Vercel. Review the selected account and prices before approving any changes.
