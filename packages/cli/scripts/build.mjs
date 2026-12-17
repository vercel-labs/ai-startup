// Bundles src/index.ts into a single ESM file. The feature kit is a workspace
// package, so bundling is what keeps a private dependency from escaping into
// the published tarball.
import { rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, context } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const watch = process.argv.includes("--watch");

await rm(resolve(root, "dist"), { recursive: true, force: true });

/** @type {import("esbuild").BuildOptions} */
const options = {
  entryPoints: [resolve(root, "src/index.ts")],
  outfile: resolve(root, "dist/index.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22.13",
  sourcemap: false,
  legalComments: "none",
  // Bundled cross-spawn resolves Windows command shims and requires Node builtins.
  banner: {
    js: 'import {createRequire} from "node:module"; const require = createRequire(import.meta.url);',
  },
  packages: "bundle",
  logLevel: "info",
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
