# Quick start

Create an app with the interactive wizard, configure its database, and start the development server. Install the [latest Node.js LTS release](https://nodejs.org/) (24 or newer) first. npm includes npx, so you can run the CLI without a global install.

## Create an app

```bash
# Run from the folder where you keep projects
npx ai-startup my-startup
```

Choose a new directory name, then select optional features, integrations, and a package manager. Review the plan and confirm to write the files. The wizard offers to install dependencies, initialize Git, and [set up Vercel](/docs/setup).

## Preview a project

Pass `--dry-run` to see the plan before creating a directory. During creation, `--features` replaces the default selection. Use `none` for the core app.

```bash
# Preview an app with a blog and no integrations
npx ai-startup my-startup --features blog --no-integrations --dry-run
```

See [Commands](/docs/commands) for the full list of options.

## Run locally

Open the generated directory. If you skipped setup, follow `SETUP.md` or run `npx ai-startup setup` to configure the database and environment first.

```bash
cd my-startup
npm run dev
```

Use the equivalent command for your package manager. Visit [localhost:3000](http://localhost:3000), create an account, and open the assistant from the dashboard.

## Make your first change

Check `npx ai-startup@latest --help` for `add`. If available, run `npx ai-startup add` from the project root to choose a page, feature, or connection. See [Extend your app](/docs/add) for a preview before you write changes.
