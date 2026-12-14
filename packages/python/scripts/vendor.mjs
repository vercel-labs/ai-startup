// Copies the built npm CLI (bin, dist, templates) into the Python package and
// syncs its version, so the wheel runs the exact files npm publishes. Run after
// `pnpm --filter ai-startup build`.
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = resolve(root, "../cli");
const vendor = resolve(root, "src/ai_startup/_vendor");

try {
  await stat(resolve(cli, "dist/index.js"));
} catch {
  console.error("packages/cli/dist/index.js is missing; build the CLI first.");
  process.exit(1);
}

await rm(vendor, { recursive: true, force: true });
await mkdir(vendor, { recursive: true });
await cp(resolve(cli, "bin"), resolve(vendor, "bin"), { recursive: true });
await cp(resolve(cli, "dist"), resolve(vendor, "dist"), { recursive: true });
// Same exclusion as the npm "files" list: _authored is source, not output.
await cp(resolve(cli, "templates"), resolve(vendor, "templates"), {
  recursive: true,
  filter: (src) => !src.includes("/templates/_authored"),
});

const { version } = JSON.parse(
  await readFile(resolve(cli, "package.json"), "utf8"),
);
const pyproject = resolve(root, "pyproject.toml");
const toml = await readFile(pyproject, "utf8");
await writeFile(
  pyproject,
  toml.replace(/^version = ".*"$/m, `version = "${version}"`),
);

console.log(`Vendored ai-startup ${version} into ${vendor}`);
