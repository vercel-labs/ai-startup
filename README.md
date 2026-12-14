<a href="https://vercel.com/labs#active-experiments"><img alt="Vercel Labs Experiment" src="https://img.shields.io/badge/LABS-EXPERIMENT-0a0a0a.svg?style=for-the-badge&logo=Vercel&labelColor=000000" height="28"></a>

# ai-startup

[![npm version](https://img.shields.io/npm/v/ai-startup?style=flat-square&labelColor=000&color=000)](https://www.npmjs.com/package/ai-startup)
[![Apache-2.0 License](https://img.shields.io/badge/License-Apache--2.0-000?style=flat-square&labelColor=000&color=000)](#license)

The source for [`ai-startup`](https://www.npmjs.com/package/ai-startup), a CLI
that generates a deployable AI-native startup: a marketing site, email/password
authentication, a dashboard, and an [eve](https://eve.dev) assistant. It then
sets the app up on Vercel.

```bash
npx ai-startup
```

To use the CLI, read the [package README](packages/cli/README.md). This README
covers working on the repository.

## Repository layout

| Path | What it is |
| --- | --- |
| [`examples/reference-app`](examples/reference-app) | The hand-built Next.js app every template is copied from. Change the app here. |
| [`packages/cli`](packages/cli) | The `ai-startup` CLI: the feature catalog, the generator, the setup walkthrough, and the templates. |
| [`packages/feature-kit`](packages/feature-kit) | The types that feature definitions are written against. Bundled into the CLI. |
| [`packages/python`](packages/python) | The PyPI distribution, which runs the same CLI through Node. |
| [`skills/ai-startup`](skills/ai-startup) | The agent skill that teaches coding agents to use the CLI. |
| [`docs/engine-spec.md`](docs/engine-spec.md) | The design of the generator engine. |

The templates in `packages/cli/templates` are generated from the reference app,
so don't edit them by hand. Change the reference app, then sync:

```bash
cd packages/cli && node scripts/sync-templates.mjs
```

`node scripts/sync-templates.mjs --check` fails when the templates and the
reference app differ, and packing the CLI runs that check first.

## Development

You need Node.js 24 and pnpm 11. Install from the repository root:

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
all five required settings listed below. Deployments and direct app builds
always require a configured environment.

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

Open http://localhost:3000, sign up, and visit `/dashboard`. Point it at a
development database, never production: `db:push` changes the schema directly.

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
