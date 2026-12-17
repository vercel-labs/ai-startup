#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# npm pack runs prepack, including the build and template consistency check.
(cd packages/cli && npm pack --silent --pack-destination "$work")
npm install --prefix "$work/npm" --no-audit --no-fund "$work"/*.tgz

node scripts/check-packed-cli.mjs "$work/npm/node_modules/ai-startup/bin/ai-startup.mjs"

# Vendor in a scratch copy because vendor.mjs rewrites pyproject.toml.
mkdir -p "$work/python/src/ai_startup"
cp -R packages/python/{scripts,README.md,pyproject.toml} "$work/python/"
cp packages/python/src/ai_startup/*.py "$work/python/src/ai_startup/"
ln -s "$PWD/packages/cli" "$work/cli"
node "$work/python/scripts/vendor.mjs"
cd "$work"
uv build --wheel python
uv venv venv
uv pip install --python venv/bin/python python/dist/*.whl

for bin in "$work/npm/node_modules/.bin/ai-startup" "$work/venv/bin/ai-startup"; do
  echo "Testing $bin"
  sample=$(mktemp -d "$work/sample.XXXXXX")
  (
    cd "$sample"
    "$bin" --help | grep create
    "$bin" help add | grep -- --pages
    "$bin" add connections --help | grep -- --registry
    "$bin" list --json | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8"))'
    "$bin" create demo --features blog --yes --no-install --no-git --no-setup
    test -s demo/_posts/hello-world.md
    node -e 'require("node:assert/strict").equal(require("./demo/package.json").name, "demo")'
    "$bin" setup demo --dry-run
  )
done
