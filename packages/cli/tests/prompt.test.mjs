// The prompts are the part of the CLI a person actually touches, and they
// refuse to run without a TTY. Rather than spawn a pty per assertion, these
// tests hand the kit a pair of in-memory streams that claim to be one.

import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";

const {
  confirm,
  multiselect,
  PromptCancelledError,
  select,
  setPromptStreams,
  stepAction,
  text,
} = await import("../src/tui/prompt.ts");

const { stripAnsi, width } = await import("../src/tui/ansi.ts");

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI cursor movement delimits the frames.
const cursorUp = /\u001B\[(\d+)A/;

const KEYS = {
  enter: "\r",
  space: " ",
  down: "\u001B[B",
  right: "\u001B[C",
  up: "\u001B[A",
  "ctrl-c": "\u0003",
};

const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));

/**
 * Runs one prompt against fake streams, typing `keys` once it has painted.
 * Returns the prompt's value and everything it drew. A prompt that never
 * settles is a bug, so this fails rather than hanging the suite.
 */
async function drive(open, keys, columns = 80, rows = 24) {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  output.isTTY = true;
  output.columns = columns;
  output.rows = rows;

  let drawn = "";
  output.on("data", (chunk) => {
    drawn += chunk;
  });

  const restore = setPromptStreams({ input, output });
  try {
    // Settle the prompt's promise immediately. A cancel rejects mid-loop, and
    // an unobserved rejection fails the run before the assertion sees it.
    const settled = open().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    // Keypresses only register once the prompt is listening, and readline
    // needs real time to decide an escape sequence is complete.
    await tick();
    for (const key of keys) {
      if (typeof key === "number") {
        output.columns = key;
        output.emit("resize");
      } else {
        input.write(KEYS[key] ?? key);
      }
      await tick(key === "\u001b" ? 90 : 20);
    }
    const result = await Promise.race([
      settled,
      tick(2000).then(() => ({
        error: new Error(`prompt never settled. Drew:\n${drawn}`),
      })),
    ]);
    if (result.error) throw result.error;
    assert.equal(output.listenerCount("resize"), 0);
    return { value: result.value, drawn };
  } finally {
    setPromptStreams(restore);
  }
}

/* -------------------------------------------------------------------------- */

test("text accepts what you type and falls back to the placeholder", async () => {
  const typed = await drive(
    () => text({ message: "Project name" }),
    [..."acme", "enter"],
  );
  assert.equal(typed.value, "acme");
  assert.match(typed.drawn, /Project name/);

  const defaulted = await drive(
    () => text({ message: "Project name", placeholder: "my-startup" }),
    ["enter"],
  );
  assert.equal(defaulted.value, "my-startup");
});

test("text re-prompts instead of returning a value its caller rejected", async () => {
  const { value, drawn } = await drive(
    () =>
      text({
        message: "Project name",
        validate: (input) => (input.includes(" ") ? "No spaces." : undefined),
      }),
    // Rejected, then edited back to something acceptable: " name" is five
    // characters, so five backspaces leave "bad".
    [..."bad name", "enter", ..."\u007F".repeat(5), ..."-ok", "enter"],
  );
  assert.equal(value, "bad-ok");
  assert.match(drawn, /No spaces\./);
});

test("backspace edits the buffer rather than the screen only", async () => {
  const { value } = await drive(
    () => text({ message: "Name" }),
    [..."acmee", "\u007F", "enter"],
  );
  assert.equal(value, "acme");
});

test("confirm answers to y and n without needing Enter", async () => {
  assert.equal(
    (await drive(() => confirm({ message: "Go?" }), ["n"])).value,
    false,
  );
  assert.equal(
    (await drive(() => confirm({ message: "Go?" }), ["y"])).value,
    true,
  );
  assert.equal(
    (
      await drive(
        () => confirm({ message: "Go?", initialValue: false }),
        ["enter"],
      )
    ).value,
    false,
  );
});

test("select moves over separators and disabled rows", async () => {
  const options = [
    { value: "__group", label: "Group", separator: true },
    { value: "a", label: "A" },
    { value: "b", label: "B", disabled: "not installed" },
    { value: "c", label: "C" },
  ];
  // Starts on the first selectable row, so one step down must land on C.
  const { value } = await drive(
    () => select({ message: "Pick", options }),
    ["down", "enter"],
  );
  assert.equal(value, "c");
});

test("select cannot return a disabled option", async () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B", disabled: "not installed" },
  ];
  const { value } = await drive(
    () => select({ message: "Pick", options }),
    ["down", "down", "enter"],
  );
  assert.equal(value, "a");
});

test("multiselect toggles, keeps its defaults, and reports them in order", async () => {
  const options = [
    { value: "blog", label: "Blog" },
    { value: "analytics", label: "Analytics" },
    { value: "sandbox", label: "Sandbox" },
  ];
  const { value } = await drive(
    () =>
      multiselect({
        message: "What should be in it?",
        options,
        initialValues: ["blog"],
      }),
    ["down", "space", "enter"],
  );
  assert.deepEqual(value, ["blog", "analytics"]);

  // Unticking the only default leaves an empty selection, not the default.
  const cleared = await drive(
    () => multiselect({ message: "Pick", options, initialValues: ["blog"] }),
    ["space", "enter"],
  );
  assert.deepEqual(cleared.value, []);
});

test("multiselect refuses an empty answer when one is required", async () => {
  const options = [{ value: "a", label: "A" }];
  const { value, drawn } = await drive(
    () => multiselect({ message: "Pick", options, required: true }),
    ["enter", "space", "enter"],
  );
  assert.deepEqual(value, ["a"]);
  assert.match(drawn, /Pick at least one/);
});

// A row wider than the window occupies two rows on screen but one line in the
// frame. Clearing by line count then leaves the overflow on screen, and every
// later repaint pushes another copy of it down the terminal.
test("a repaint clears the rows the terminal wrapped, not the lines drawn", async () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: `B ${"long ".repeat(30)}` },
  ];
  const { drawn } = await drive(
    () => select({ message: "Pick", options }),
    // The labels are wrapped by the panel. Shrinking the terminal reflows
    // those already painted rows before the next resize repaint.
    [40, "down", "enter"],
  );
  // The first paint writes only "erase below", so the frame it drew is what
  // sits between that and the cursor-up the second paint opens with.
  const erased = drawn.indexOf("\u001B[0J") + "\u001B[0J".length;
  const [, cleared] = cursorUp.exec(drawn);
  const firstFrame = drawn.slice(erased, drawn.search(cursorUp));
  const linesDrawn = firstFrame.split("\n").length - 1;
  assert.ok(
    Number(cleared) > linesDrawn,
    `cleared ${cleared} rows for ${linesDrawn} lines, one of which wrapped`,
  );
});

test("ctrl-c rejects rather than resolving with a half-made choice", async () => {
  await assert.rejects(
    () => drive(() => text({ message: "Name" }), [..."ac", "ctrl-c"]),
    PromptCancelledError,
  );
});

test("a prompt restores the cursor it hid", async () => {
  const { drawn } = await drive(() => confirm({ message: "Go?" }), ["y"]);
  assert.ok(drawn.startsWith("\u001B[?25l"), "hides the cursor before drawing");
  assert.ok(drawn.endsWith("\u001B[?25h"), "shows it again once it is done");
});

test("a cancelled prompt still restores the cursor", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  output.isTTY = true;
  output.columns = 80;
  let drawn = "";
  output.on("data", (chunk) => {
    drawn += chunk;
  });

  const restore = setPromptStreams({ input, output });
  const settled = confirm({ message: "Go?" }).catch((error) => error);
  await tick();
  input.write(KEYS["ctrl-c"]);
  setPromptStreams(restore);

  assert.ok((await settled) instanceof PromptCancelledError);
  assert.ok(
    drawn.endsWith("\u001B[?25h"),
    "a cancel is not a reason to leave it hidden",
  );
});

test("a connection prompt hides both the typed value and submission", async () => {
  const value = "postgres://a:private@demo.neon.tech/db";
  const result = await drive(
    () => text({ message: "Database", secret: true }),
    [value, "enter"],
  );
  assert.equal(result.value, value);
  assert.doesNotMatch(result.drawn, /postgres|private|neon/);
  assert.match(result.drawn, /hidden/);
});

function frames(drawn) {
  return drawn
    .split("\u001B[0J")
    .slice(1, -1)
    .map((frame) => stripAnsi(frame.split(cursorUp)[0]).trimEnd().split("\n"));
}

test("the create wizard replaces each step and reflows the focused description on resize", async () => {
  const options = [
    {
      value: "blog",
      label: "Markdown blog",
      group: "Pages",
      hint: "Write posts in Markdown.",
    },
    { value: "metrics", label: "Analytics", hint: "Measure page views." },
  ];
  const { drawn, value } = await drive(
    () =>
      multiselect({
        stage: "Project",
        message: "Optional features",
        options,
        initialValues: ["blog"],
      }),
    [40, "down", "space", "enter"],
  );
  const [wide, narrow, moved, toggled] = frames(drawn);
  assert.equal(frames(drawn).length, 4);
  assert.ok(
    wide.some((row) => row.includes("Markdown blog") && row.includes("Pages")),
  );
  assert.match(wide.join("\n"), /1 of 2 selected/);
  assert.match(narrow.join("\n"), /Project +2\/4/);
  assert.ok(narrow.every((row) => width(row) <= 40));
  assert.ok(
    narrow.findIndex((row) => row.includes("Write posts")) >
      narrow.findIndex((row) => row.includes("Analytics")),
  );
  assert.match(moved.join("\n"), /Measure page views/);
  assert.doesNotMatch(moved.join("\n"), /Write posts/);
  assert.match(toggled.join("\n"), /2\/2/);
  assert.deepEqual(value, ["blog", "metrics"]);
  assert.equal(drawn.split("\u001B[0J").at(-1), "\u001B[?25h");
});

test("long paths scroll within the input without changing the submitted value", async () => {
  const path = `./${"folder/".repeat(14)}demo`;
  const { drawn, value } = await drive(
    () => text({ message: "Directory", stage: "Project", initialValue: path }),
    ["enter"],
    36,
  );
  const [first] = frames(drawn);
  assert.ok(first.every((row) => width(row) <= 36));
  assert.match(first.join("\n"), /demo/);
  assert.equal(value, path);
});

test("setup actions support horizontal arrows and label previews without suggesting execution", async () => {
  const { drawn, value } = await drive(
    () =>
      stepAction({ message: "Run this step?", canSkip: true, dryRun: true }),
    ["right", "enter"],
  );
  assert.equal(value, "skip");
  assert.match(drawn, /Next/);
  assert.doesNotMatch(drawn, /Run/);
  const required = await drive(
    () => stepAction({ message: "Run this step?", canSkip: false }),
    ["down", "enter"],
  );
  assert.equal(required.value, "quit");
  assert.doesNotMatch(required.drawn, /Skip/);
  assert.ok(
    !required.drawn.includes("\u001B[1m"),
    "keep setup controls regular",
  );
});

const review = {
  name: "demo",
  directory: "./demo",
  manager: "pnpm",
  files: 176,
  features: [
    "Markdown blog",
    "Web Analytics",
    "Bot protection",
    "Speed Insights",
  ],
  integrations: ["GitHub", "Notion", "Vercel"],
  connector: "demo-connector",
};

test("review shows counts first and expands without changing the decision", async () => {
  const { drawn, value } = await drive(
    () =>
      confirm({
        message: "Create?",
        review,
        yesLabel: "Create project",
        noLabel: "Cancel",
      }),
    ["right", "d", "D", "enter"],
  );
  assertTransparent(drawn);
  const [summary, , expanded, collapsed] = frames(drawn).map((rows) =>
    rows.join("\n"),
  );
  assert.match(summary, /176 +4 +3/);
  assert.match(summary, /Files +Features +Integrations/);
  assert.match(summary, /D +details/);
  assert.doesNotMatch(summary, /Markdown blog|demo-connector/);
  assert.match(expanded, /Markdown blog/);
  assert.match(expanded, /GitHub/);
  assert.match(expanded, /demo-connector/);
  assert.doesNotMatch(collapsed, /Markdown blog|GitHub/);
  assert.equal(value, false);
  assert.equal(drawn.split("\u001B[0J").at(-1), "\u001B[?25h");
});

test("review details stay scrollable on a small terminal", async () => {
  const { drawn } = await drive(
    () =>
      confirm({
        message: "Create?",
        review,
        yesLabel: "Create project",
        noLabel: "Cancel",
      }),
    ["d", ...Array(18).fill("down"), "d", "n"],
    40,
    16,
  );
  const all = frames(drawn);
  for (const frame of all) {
    assert.ok(frame.length < 16);
    assert.ok(frame.every((line) => width(line) <= 40));
    assert.ok(frame.some((line) => line.includes("Create project")));
  }
  assert.match(all.at(-2).join("\n"), /demo-connector/);
  assert.doesNotMatch(all.at(-1).join("\n"), /demo-connector/);
});

test("the Git prompt defaults to Yes, shows completed work and leaves no history", async () => {
  const { drawn, value } = await drive(
    () =>
      confirm({
        message: "Initialize a Git repository?",
        project: {
          name: "demo",
          status: ["Files created", "Dependencies installed"],
        },
      }),
    ["enter"],
    40,
    16,
  );
  assert.equal(value, true);
  const [frame] = frames(drawn);
  assert.match(frame.join("\n"), /[▌>] Yes +No/);
  assert.match(frame.join("\n"), /Dependencies installed/);
  assert.doesNotMatch(frame.join("\n"), /Review|Features|Integrations/);
  assert.equal(drawn.split("\u001B[0J").at(-1), "\u001B[?25h");
});

test("the detail pane follows focus and keeps the description on narrow terminals", async () => {
  const { featurePreviews } = await import("../src/tui/previews.ts");
  const options = [
    {
      value: "speed-insights",
      label: "Speed Insights",
      preview: featurePreviews["speed-insights"],
    },
    { value: "blog", label: "Markdown blog", preview: featurePreviews.blog },
  ];
  const { drawn, value } = await drive(
    () =>
      multiselect({ stage: "Project", message: "Optional features", options }),
    ["down", 40, "A", "enter"],
  );
  const [speed, blog, narrow] = frames(drawn);
  assert.match(speed.join("\n"), /Measure load time/);
  assert.match(speed.join("\n"), /Core Web Vitals +Sample/);
  assert.match(speed.join("\n"), /LCP .*1.8 s/);
  assert.equal(speed.length, blog.length);
  assert.match(blog.join("\n"), /Write posts in Markdown/);
  assert.match(blog.join("\n"), /Blog routes/);
  assert.doesNotMatch(blog.join("\n"), /Core Web Vitals/);
  assert.doesNotMatch(narrow.join("\n"), /Blog routes/);
  assert.match(narrow.join("\n"), /Write posts in Markdown/);
  assert.ok(narrow.every((line) => width(line) <= 40));
  assert.deepEqual(value, ["speed-insights", "blog"]);
  assertTransparent(drawn);
});

test("every picker preview fits the split layout and prioritizes the description", async () => {
  const { featurePreviews, integrationPreviews, renderPreview } = await import(
    "../src/tui/previews.ts"
  );
  for (const preview of [
    ...Object.values(featurePreviews),
    ...Object.values(integrationPreviews),
  ]) {
    for (let columns = 30; columns <= 36; columns++) {
      const rows = renderPreview(preview, columns, 12);
      const short = renderPreview(preview, columns, 7);
      assert.equal(short.join(" "), preview.description);
      assert.equal(rows.length, 9, preview.title);
      assert.deepEqual(rows.slice(0, short.length), short);
      assert.ok(rows.every((row) => width(row) <= columns));
      assert.ok(rows[4].includes(preview.title));
      assertTransparent(rows.join("\n"));
    }
  }
});

function assertTransparent(output) {
  // Only weight and underline may vary. No faint, reverse or explicit colors.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: inspect ANSI styling codes.
  for (const [, parameters] of output.matchAll(/\u001B\[([0-9;]+)m/g)) {
    assert.ok(["1", "22", "4", "24"].includes(parameters), parameters);
  }
}

test("View more opens with Space or Enter and is excluded from select-all", async () => {
  const open = () =>
    multiselect({
      message: "Integrations",
      options: [
        { value: "github", label: "GitHub" },
        { value: "more", label: "View more…", action: true },
      ],
    });
  assert.deepEqual((await drive(open, ["a", "enter"])).value, ["github"]);
  for (const key of ["space", "enter"]) {
    const result = await drive(open, ["space", "down", key]);
    assert.deepEqual(result.value, ["github", "more"]);
  }
});

test("search preserves earlier selections, skips disabled matches and accepts j, k and a", async () => {
  const { value, drawn } = await drive(
    () =>
      multiselect({
        message: "Eve",
        searchable: true,
        options: [
          { value: "jira", label: "Jira" },
          { value: "kit", label: "Kit", disabled: "added" },
          { value: "kernel", label: "Kernel" },
        ],
      }),
    ["j", "i", "r", "a", "space", "x", "\u001b", "k", "space", "enter"],
  );
  assert.deepEqual(value, ["jira", "kernel"]);
  assert.match(drawn, /No matches/);
});
