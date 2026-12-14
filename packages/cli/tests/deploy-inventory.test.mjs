// `vercel deploy --dry --json` reports the files it excluded as well as the
// files it would upload. A guard that searches that output for `.env.local`
// therefore blocks the deploy of every project whose `.vercelignore` works,
// which is the bug this file exists to keep fixed.

import assert from "node:assert/strict";
import { test } from "node:test";

const { uploadedEnvFiles } = await import("../src/setup/vercel.ts");

/** The shape the CLI really emits, trimmed to the keys the guard reads. */
function inventory({ files, ignored }) {
  return JSON.stringify({
    framework: { name: "Next.js", slug: "nextjs" },
    fileCount: files.length,
    ignoredCount: ignored.length,
    ignored,
    directories: [{ path: "app", fileCount: 1, size: 10 }],
    largestFiles: files.map((path) => ({ path, size: 10 })),
    files: files.map((path) => ({ path, size: 10, mode: 33188, sha: "abc" })),
  });
}

test("an excluded .env.local is not a leak", () => {
  const output = inventory({
    files: [".env.example", "app/layout.tsx", "package.json"],
    ignored: [".env.local", ".git", "node_modules"],
  });
  assert.deepEqual(uploadedEnvFiles(output), []);
});

test("an uploaded env file is a leak, wherever it sits", () => {
  const output = inventory({
    files: [".env.local", "apps/web/.env.production.local", "package.json"],
    ignored: [".git"],
  });
  assert.deepEqual(uploadedEnvFiles(output), [
    ".env.local",
    "apps/web/.env.production.local",
  ]);
});

test(".env.example is authored and ships", () => {
  const output = inventory({ files: [".env.example"], ignored: [] });
  assert.deepEqual(uploadedEnvFiles(output), []);
});

test("output that is not an inventory reads as unknown, not as clean", () => {
  assert.equal(uploadedEnvFiles(""), null);
  assert.equal(uploadedEnvFiles("Retrieving project…\n"), null);
  assert.equal(uploadedEnvFiles('{"framework":{"name":"Next.js"}}'), null);
  assert.equal(uploadedEnvFiles("{ truncated"), null);
});

test("a banner ahead of the JSON does not defeat the parse", () => {
  const output = `Vercel CLI 59.19.1\n${inventory({
    files: [".env.local"],
    ignored: [],
  })}`;
  assert.deepEqual(uploadedEnvFiles(output), [".env.local"]);
});
