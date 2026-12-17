// Command layout is what a person reads before they agree to run a step, so
// the wrapping rules are pinned here rather than inferred from a dry run.

import assert from "node:assert/strict";
import { test } from "node:test";

const { presentCommand } = await import("../src/tui/output.ts");

test("a short command stays on one line", () => {
  assert.deepEqual(presentCommand("vercel link", 64), ["vercel link"]);
});

test("a long command stays one line, flags included", () => {
  const command =
    "vercel connect create google --connection-method oauth --name acme --data @./google-oauth.json --scope team_example_with_a_long_name";
  assert.deepEqual(presentCommand(command), [command]);
});

test("a quoted argument stays inside the one line", () => {
  const command =
    'stripe products create --name Pro --description "Pro plan: 500K assistant tokens a month."';
  assert.deepEqual(presentCommand(command), [command]);
});

test("a command wraps inside the frame instead of past it", () => {
  const command =
    'stripe products create --name Pro --description "Pro plan: 500K assistant tokens a month."';
  const lines = presentCommand(command, 40);
  assert.ok(lines.length > 1);
  assert.ok(lines.every((line) => line.length <= 40));
  assert.equal(lines.join(" "), command);
});

test("option descriptions align at normal widths and stack in a narrow terminal", async () => {
  const { formatRows } = await import("../src/tui/layout.ts");
  const { stripAnsi, width } = await import("../src/tui/ansi.ts");
  const rows = [
    [
      "--pages <PATHS>",
      "Add a public page or a signed-in page with a navigation link",
    ],
    ["--yes", "Apply changes"],
  ];
  const wide = formatRows(rows, 64).map(stripAnsi);
  assert.equal(wide[0].indexOf("Add"), wide[2].indexOf("Apply"));
  assert.equal(wide[1].search(/\S/), wide[0].indexOf("Add"));
  const narrow = formatRows(rows, 36);
  assert.equal(stripAnsi(narrow[0]), "  --pages <PATHS>");
  assert.ok(narrow.every((line) => width(line) <= 36));
});
