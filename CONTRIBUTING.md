# Contributing to ai-startup

To generate an app, start with the [quick start](README.md#quick-start).
To change the CLI, its templates, or the reference app, start from the repository root.

## Development

Use Node.js 24 or newer and the pnpm version in `package.json`.
Install [uv](https://docs.astral.sh/uv/) for the Python packaging check.

```bash
pnpm install --frozen-lockfile
```

## Repository layout

| Path | What it is |
| --- | --- |
| [`apps/web`](apps/web) | The public ai-startup website, CLI guides and docs search. |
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
node packages/cli/scripts/sync-templates.mjs
```

`node packages/cli/scripts/sync-templates.mjs --check` fails when the templates and the
reference app differ, and packing the CLI runs that check first.

## Checks

Run these checks from the repository root before opening a pull request.

```bash
pnpm format:check
node packages/cli/scripts/sync-templates.mjs --check
pnpm typecheck
pnpm lint
pnpm test
pnpm test:cli
```

`pnpm test` builds the packages before testing them. `pnpm test:cli` installs
fresh npm and Python packages in temporary directories, checks help and JSON
output, generates sample apps, and previews setup without provisioning services.
It requires Bash, npm, and uv.

On a fresh checkout, the root `pnpm build` and `pnpm test` commands use
offline placeholder values for the reference app. They write no environment
files. If you set any required variable or add an app environment file, provide
all five required settings listed below. Deployments and direct app builds
always require a configured environment.

To run one suite, use `pnpm --filter ai-startup test` or `pnpm --filter reference-app test`.

## Try the packaged CLI

Build a tarball and run it outside the repository to check what npm users get.

```bash
work=$(mktemp -d)
(cd packages/cli && npm pack --pack-destination "$work")
npm install --prefix "$work" --no-audit --no-fund "$work"/ai-startup-*.tgz
(cd "$work" && ./node_modules/.bin/ai-startup)
```

For a faster iteration loop, run `pnpm --filter ai-startup build` followed by
`node packages/cli/bin/ai-startup.mjs --help`.

## Try the coding agent skill locally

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
team, runs `setup --agent` and checks Neon and Stripe through the Vercel CLI.
It opens Marketplace only for required decisions, verifies the connection
and asks before a possible Production release. Owner sign-up opens privately in your browser. See the
[agent setup protocol](apps/web/public/docs/agents.md#agent-setup-protocol).

## Run the website

Run `pnpm --filter web dev` and open http://localhost:3001. Edit the guides in
`apps/web/public/docs`. Run `pnpm --filter web build` and then
`pnpm --filter web test` to check the production site and docs search.

Set the Vercel project's Root Directory to `apps/web` and use the Next.js preset.
The website needs no application secrets. Keep `examples/reference-app` local
for template development and testing.

## Run the reference app

To test the full flow, including Vercel setup, generate an app with the packed
CLI above. Its `setup` step provisions everything, so you don't copy keys by
hand.

Return to the repository root. The reference app itself has no setup command. It reads
`examples/reference-app/.env.local`, which needs `DATABASE_URL`,
`BETTER_AUTH_SECRET` (at least 32 characters), `BETTER_AUTH_URL`,
`STRIPE_SECRET_KEY` (a sandbox key), and `STRIPE_WEBHOOK_SECRET` (from
`stripe listen`). The [reference app README](examples/reference-app/README.md)
explains each one, the schema, and the test suites. Then start it:

```bash
pnpm --filter reference-app dev
```

Open http://localhost:3000 for the package homepage. To try the dashboard,
sign up at http://localhost:3000/sign-up and open `/dashboard`.
Use a development database because `db:push` changes the schema directly.

## Releasing

Merging a pull request runs CI. The [release workflow](.github/workflows/release.yml)
publishes to npm only on a matching version tag.

1. Check `npm view ai-startup version` and choose an unpublished version in
   `packages/cli/package.json`. A manual release may already exist on npm.
2. Run `pnpm --filter ai-startup sync:skill`, review the generated catalog,
   and run the [checks](#checks). Commit the release changes.
3. Confirm npm trusted publishing is configured for
   `vercel-labs/ai-startup` and `release.yml`. From the reviewed release
   commit, push the matching tag to the public repository.

   ```bash
   version=$(node -p "require('./packages/cli/package.json').version")
   git tag "v$version" && git push https://github.com/vercel-labs/ai-startup.git "refs/tags/v$version"
   ```

4. Verify the workflow and the published version on [npm](https://www.npmjs.com/package/ai-startup).
   PyPI is a separate release. To publish the same CLI there, vendor the built
   package, then build and upload the Python distribution.

   ```bash
   node packages/python/scripts/vendor.mjs
   (cd packages/python && uv build && uv publish)
   ```
