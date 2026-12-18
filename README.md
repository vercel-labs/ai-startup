<a href="https://vercel.com/labs#active-experiments"><img alt="Vercel Labs Experiment" src="https://img.shields.io/badge/LABS-EXPERIMENT-0a0a0a.svg?style=for-the-badge&logo=Vercel&labelColor=000000" height="28"></a>

# ai-startup

[![npm version](https://img.shields.io/npm/v/ai-startup?style=flat-square&labelColor=000&color=000)](https://www.npmjs.com/package/ai-startup)
[![Apache-2.0 License](https://img.shields.io/badge/License-Apache--2.0-000?style=flat-square&labelColor=000&color=000)](#license)

The source for [`ai-startup`](https://www.npmjs.com/package/ai-startup), a CLI
that generates a subscription product or an invite-only internal workspace
with an [Eve](https://eve.dev) assistant. It then sets the app up on Vercel.

```bash
npx ai-startup
```

Inside a generated project, run `npx ai-startup add` to add pages, features
or connections. Search the add catalog for Eve channels and extensions.
Coding agents can preview changes with `npx ai-startup add blog --json`.

To use the CLI, read the [package README](packages/cli/README.md). This README
covers working on the repository.

## Repository layout

| Path | What it is |
| --- | --- |
| [`apps/web`](apps/web) | The ai-startup marketing site, CLI docs, and search. |
| [`examples/reference-app`](examples/reference-app) | The hand-built Next.js app that supplies the shared template. |
| [`examples/custom-skills`](examples/custom-skills) | Optional in-chat skill authoring for internal workspaces using Eve and Vercel Blob. |
| [`packages/cli`](packages/cli) | The `ai-startup` CLI: the feature catalog, the generator, the setup walkthrough, and the templates. |
| [`packages/feature-kit`](packages/feature-kit) | The types that feature definitions are written against. Bundled into the CLI. |
| [`packages/python`](packages/python) | The PyPI distribution, which runs the same CLI through Node. |
| [`skills/ai-startup`](skills/ai-startup) | The agent skill that teaches coding agents to use the CLI. |
| [`docs/engine-spec.md`](docs/engine-spec.md) | The design of the generator engine. |

Edit the reference app for shared code or `packages/cli/templates/_authored/`
for template-specific files like the internal workspace. Regenerate the
packaged copies after editing the sources.

```bash
cd packages/cli && node scripts/sync-templates.mjs
```

`node scripts/sync-templates.mjs --check` fails when the templates and the
reference app differ, and packing the CLI runs that check first.

## Development

Use the latest Node.js LTS release (24 or newer) and pnpm 11. Install from the repository root:

```bash
pnpm install
```

Run every check from the root, the same ones CI runs on each pull request:

```bash
pnpm typecheck && pnpm lint && pnpm build && pnpm test && pnpm format:check
```

On a fresh checkout, the root `pnpm build` and `pnpm test` commands use
offline placeholder values for the reference app. They write no environment
files. If you set any required variable or add an app environment file, provide
all five required settings listed below. Direct builds and deployments of the reference
app require its environment settings.

To check one package:

```bash
pnpm --filter ai-startup test
```

```bash
pnpm --filter reference-app typecheck && pnpm --filter reference-app lint && pnpm --filter reference-app test
```

### Try the CLI as a user would

Pack the CLI and run the tarball from outside the repository. This runs exactly
what npm would ship, with no workspace links:

```bash
cd packages/cli && npm pack --pack-destination /tmp/ais-pack
```

```bash
npx -y --package="$(ls /tmp/ais-pack/ai-startup-*.tgz | tail -1)" ai-startup
```

To run it without packing, build it and call the binary directly:

```bash
cd packages/cli && pnpm build && node bin/ai-startup.mjs --help
```

### Try the coding agent skill locally

From the repository root, link the skill into a temporary project and install
the local npm tarball there. Skill edits are live. Repack after CLI changes.

```bash
work=$(mktemp -d)
mkdir -p "$work/.agents/skills" "$work/.claude/skills"
ln -s "$PWD/skills/ai-startup" "$work/.agents/skills/ai-startup"
ln -s "$PWD/skills/ai-startup" "$work/.claude/skills/ai-startup"
(cd packages/cli && npm pack --silent --pack-destination "$work")
npm install --prefix "$work" --no-audit --no-fund "$work"/ai-startup-*.tgz
cd "$work" && git init -q
ln -s node_modules/.bin/ai-startup ai-startup
```

Start Codex, Claude Code, or OpenCode there and try this prompt.

> Use the ai-startup skill with `./ai-startup` for every command. Preview
> an internal workspace called acme with GitHub and Notion. List the team
> skills and show the command you ran. Stop after the preview.

Expect `--mode internal`, `--json --summary`, three team skills, no blog or billing, and no
`acme` directory. The preview doesn't provision services or connect accounts.

For the full agent flow, the agent runs every command. It links the confirmed
team, runs `setup --agent` and opens Marketplace for your decisions. It
checks the connection with `--wait` and asks before a possible Production
release. Owner sign-up opens privately in your browser. See the
[agent setup protocol](packages/cli/README.md#agent-setup-protocol).

### Run the marketing site and docs

From the repository root, run `pnpm --filter web dev` and open
[localhost:3001](http://localhost:3001). The site needs no environment variables.
Edit the homepage in [apps/web/app](apps/web/app). When CLI behavior changes,
update the guides in [apps/web/public/docs](apps/web/public/docs) in the same
pull request. Register new guides in [sections.ts](apps/web/app/docs/sections.ts)
so they appear in navigation and search.

Run `pnpm --filter web build` to build the site independently. For Vercel,
select the Next.js preset, set the project root directory to `apps/web`, and
keep the default install and build commands. The site uses the workspace
lockfile and ships separately from CLI releases.

### Run the reference app

To test the full flow, including Vercel setup, generate an app with the packed
CLI above. Its `setup` step provisions everything, so you don't copy keys by
hand.

The reference app itself has no setup command. It reads
`examples/reference-app/.env.local`, which needs `DATABASE_URL`,
`BETTER_AUTH_SECRET` (at least 32 characters), `BETTER_AUTH_URL`,
`STRIPE_SECRET_KEY` (a sandbox key), and `STRIPE_WEBHOOK_SECRET` (from
`stripe listen`). The [reference app README](examples/reference-app/README.md)
explains each one, the schema, and the test suites. Then start it:

```bash
pnpm --filter reference-app dev
```

Open http://localhost:3000 for the sample product homepage. To try the dashboard,
sign up at http://localhost:3000/sign-up and open `/dashboard`.
Use a development database because `db:push` changes the schema directly.

## Releasing

1. Bump `version` in `packages/cli/package.json`.
2. Regenerate the skill's catalog with
   `pnpm --filter ai-startup sync:skill`, which a test checks.
3. Commit, then push a tag that matches the version. The
   [release workflow](.github/workflows/release.yml) checks the tag against
   `package.json`, runs the tests, and publishes to npm with provenance through
   npm trusted publishing. Packing checks the templates and builds the CLI first:

   ```bash
   git tag v1.2.3 && git push origin v1.2.3
   ```

4. For PyPI, copy the built CLI into the Python package, then build and upload
   it:

   ```bash
   node packages/python/scripts/vendor.mjs && cd packages/python && uv build && uv publish
   ```

## License

[Apache-2.0](https://github.com/vercel-labs/ai-startup/blob/main/LICENSE)

## Checking both CLI packages

Run `pnpm test:cli` after `pnpm install` with Bash, npm and [uv](https://docs.astral.sh/uv/) available.
The same check runs on pull requests and pushes to any branch. It installs fresh npm
and Python packages in temporary directories, checks help and JSON output,
generates a blog app and previews setup without provisioning services.
