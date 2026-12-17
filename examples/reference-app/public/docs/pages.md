# Pages

Generate a public page or a signed-in dashboard page and add it to the correct navigation menu. Each page starts with placeholder content.

> **Release preview.** Check that `npx ai-startup@latest --help` lists `add` before using these examples.

## Basic usage

```bash
# Choose the location and enter a slug
npx ai-startup add pages

# Add two pages by path
npx ai-startup add page about dashboard/reports
```

Use a lowercase slug such as `team-updates`. Prefix it with `dashboard/` to require sign-in.

## Routes

| Path | Visibility | Navigation |
| --- | --- | --- |
| `/about` | Public | Site header |
| `/dashboard/reports` | Signed in | Dashboard sidebar |

Edit `app/(marketing)/about/page.tsx` or `app/dashboard/reports/page.tsx` to customize the new page.

## Combine additions

Use `--pages` to add pages alongside a [feature](/docs/features). Preview the change before applying it.

```bash
npx ai-startup add --pages about,dashboard/reports --features blog --dry-run
```
