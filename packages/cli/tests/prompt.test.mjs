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
  left: "\u001B[D",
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

test("a long integration description leaves the focused option and controls visible", async () => {
  const { drawn, value } = await drive(
    () =>
      multiselect({
        stage: "Integrations",
        flow: ["Integrations", "Review"],
        message: "Assistant integrations",
        options: [
          { value: "github", label: "GitHub" },
          {
            value: "more",
            label: "View more…",
            action: true,
            hint: "A long registry description. ".repeat(18),
          },
        ],
        initialValues: ["github"],
      }),
    ["down", "enter"],
    38,
    9,
  );
  const focused = frames(drawn).at(-1);
  assert.ok(focused.length < 9);
  assert.match(focused.join("\n"), /Integrations +1\/2/);
  assert.match(focused.join("\n"), /[❯>] .*View more/);
  assert.match(focused.join("\n"), /Enter open/);
  assert.deepEqual(value, ["github", "more"]);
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
    assert.match(frame.join("\n"), /Review/);
  }
  assert.match(all.at(-2).join("\n"), /demo-connector/);
  assert.doesNotMatch(all.at(-1).join("\n"), /demo-connector/);
});

test("Escape clears a registry filter before returning with the current picks", async () => {
  const { drawn, value } = await drive(
    () =>
      multiselect({
        message: "Eve registry",
        searchable: true,
        backValue: "back",
        options: [
          { value: "channel/slack", label: "Slack" },
          { value: "connection/notion", label: "Notion" },
        ],
      }),
    ["slack", "space", "\u001b", "\u001b"],
  );
  assert.match(drawn, /Esc clear/);
  assert.match(drawn, /Esc back/);
  assert.deepEqual(value, ["channel/slack", "back"]);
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

const setup = {
  name: "my-startup",
  steps: [
    { id: "preflight", title: "Check Vercel CLI" },
    { id: "vercel-link", title: "Link a Vercel project" },
    { id: "neon", title: "Provision a Neon database", interactive: true },
    { id: "stripe-install", title: "Connect Stripe", interactive: true },
    { id: "env-pull", title: "Pull development environment variables" },
    { id: "db-push", title: "Apply schema" },
    { id: "gateway-models", title: "Check AI Gateway model access" },
    { id: "stripe-catalog:pro", title: "Pro price" },
    { id: "stripe-webhook:local", title: "Local webhook secret" },
    { id: "connect:notion", title: "Create Notion connector" },
    { id: "attach:notion", title: "Attach Notion connector" },
    { id: "connect:vercel", title: "Create Vercel connector" },
    { id: "attach:vercel", title: "Attach Vercel connector" },
    { id: "env-upload", title: "Store deployment secrets" },
    { id: "deploy", title: "Deploy to Vercel" },
  ],
};

test("setup groups the selected services and keeps the decision when viewing details", async () => {
  const { reviewSetup } = await import("../src/tui/prompt.ts");
  const { value, drawn } = await drive(
    () => reviewSetup(setup),
    ["right", "d", "D", "enter"],
    80,
    30,
  );
  const [summary, , details, collapsed] = frames(drawn).map((rows) =>
    rows.join("\n"),
  );
  assert.equal(value, false);
  assert.match(summary, /Vercel project +my-startup/);
  assert.match(summary, /Marketplace +Neon, Stripe/);
  assert.match(summary, /Integrations +Notion, Vercel/);
  assert.match(summary, /Browser approval · Neon, Stripe/);
  assert.match(summary, /charges[\s\S]*Production/);
  assert.match(summary, /Continue +Set up later/);
  assert.doesNotMatch(summary, /Attach Notion|Local webhook|Pro price/);
  for (const step of setup.steps)
    assert.ok(details.includes(step.title), step.title);
  assert.doesNotMatch(collapsed, /Attach Notion|Local webhook|Pro price/);
  const minimal = await drive(
    () => reviewSetup({ ...setup, steps: setup.steps.slice(0, 3) }),
    ["enter"],
  );
  assert.doesNotMatch(minimal.drawn, /Payments|Integrations|Stripe|Production/);
});

const neonAction = {
  message: "Run this step?",
  canSkip: true,
  step: {
    title: "Provision a Neon Postgres database",
    browser: true,
    detail:
      "1. Choose a plan and accept the terms in Vercel Marketplace.\n2. Enable Development so your app can connect locally.",
    command:
      "vercel install neon --name my-startup --no-env-pull --scope team_123456789012345678901234",
  },
  progress: {
    active: "neon",
    review: setup,
    outcomes: [
      { id: "preflight", status: "done" },
      { id: "vercel-link", status: "already" },
    ],
  },
};

test("step decisions group the instructions, browser approval and command within the terminal", async () => {
  const { value, drawn } = await drive(
    () => stepAction(neonAction),
    ["right", "enter"],
  );
  assert.equal(value, "skip");
  const [wide] = frames(drawn);
  const text = wide.join("\n");
  assert.match(text, /1 of 6 complete/);
  assert.match(text, /Provision a Neon Postgres database +Browser approval/);
  assert.match(
    text,
    /Command\n +[│|] vercel install neon --name my-startup --no-env-pull\n +[│|] +--scope team_1234/,
  );
  assert.match(text, /Run this step\?[\s\S]*Run +Skip +Stop here/);
  assert.ok(wide.length < 24);
  const small = await drive(
    () => stepAction(neonAction),
    [...Array(12).fill("down"), "right", "right", "enter"],
    40,
    16,
  );
  assert.equal(small.value, "quit");
  for (const rows of frames(small.drawn)) {
    assert.ok(rows.length < 16);
    assert.ok(rows.every((line) => width(line) <= 40));
    assert.match(rows.join("\n"), /Run this step\?/);
  }
  assert.match(frames(small.drawn).at(-1).join("\n"), /team_1234/);
});

test("groups with later actions, skipped steps or a failure never show as complete", async () => {
  const { setupProgressRows } = await import("../src/tui/setup.ts");
  const outcomes = [
    ...neonAction.progress.outcomes,
    { id: "stripe-install", status: "done" },
    { id: "neon", status: "already" },
    { id: "env-pull", status: "done" },
    { id: "db-push", status: "failed" },
    { id: "gateway-models", status: "skipped" },
    { id: "stripe-catalog:pro", status: "done" },
    { id: "connect:notion", status: "already" },
  ];
  const rows = setupProgressRows({ review: setup, outcomes }, 70, 24)
    .map(stripAnsi)
    .join("\n");
  assert.match(rows, /2 of 6 complete/);
  assert.match(rows, /Database +Needs attention/);
  assert.match(rows, /Payments +Stripe prices and webhooks · In progress/);
  assert.match(rows, /AI models +Skipped/);
  assert.match(rows, /Integrations +Notion, Vercel · In progress/);
});

test("D reveals grouped commands, keeps the action selected and fits a narrow terminal", async () => {
  const action = {
    message: "Run this step?",
    canSkip: true,
    step: {
      title: "Set up Stripe webhooks",
      detail: "Register the production endpoint and save both signing secrets.",
      aside: "Live Stripe account. This setup uses real subscription events.",
      facts: [
        ["Local", ".env.local"],
        ["Hosted", "Vercel · Preview and Production"],
        ["Endpoint", "/api/billing/webhook"],
      ],
      collapseCommands: true,
      command: [
        "stripe listen --print-secret",
        "stripe webhook_endpoints create --url https://example.com/api/billing/webhook --enabled-events invoice.paid",
        "vercel env add STRIPE_WEBHOOK_SECRET --environment production --sensitive",
      ],
      extra:
        "Run stripe listen --forward-to localhost:3000/api/billing/webhook alongside your dev server.",
    },
    progress: { ...neonAction.progress, active: "stripe-webhook" },
  };
  const { value, drawn } = await drive(
    () => stepAction(action),
    ["right", "d", "D", "enter"],
    80,
    35,
  );
  assert.equal(value, "skip");
  const [summary, , expanded, collapsed] = frames(drawn).map((rows) =>
    rows.join("\n"),
  );
  assert.match(
    summary,
    /Live Stripe account[\s\S]*Hosted +Vercel[\s\S]*D commands/,
  );
  assert.doesNotMatch(summary, /--print-secret|--enabled-events/);
  assert.match(
    expanded,
    /stripe listen --print-secret[\s\S]*--enabled-events invoice.paid[\s\S]*vercel env add[\s\S]*--forward-to[\s\S]*D summary/,
  );
  assert.doesNotMatch(collapsed, /--print-secret|--enabled-events/);
  const narrow = await drive(
    () => stepAction(action),
    ["D", "down", "d", "right", "enter"],
    40,
    16,
  );
  assert.equal(narrow.value, "skip");
  for (const frame of frames(narrow.drawn)) {
    assert.ok(frame.length < 16, frame.join("\n"));
    assert.ok(
      frame.every((line) => width(line) <= 40),
      frame.join("\n"),
    );
    assert.match(frame.join("\n"), /Run this step\?/);
  }
});

test("deployment uses the linked project, keeps the Production warning, and asks before proceeding", async () => {
  const action = {
    message: "Run this step?",
    canSkip: true,
    progress: { review: setup, active: "deploy", outcomes: [] },
    step: {
      title: "Deploy to Vercel",
      deployProject: "demo-abcd",
      detail:
        "The first deploy may go to Production.\nLater deploys create previews.",
      command: "vercel deploy --scope team_demo",
      collapseCommands: true,
    },
  };
  const wide = await drive(
    () => stepAction(action),
    ["right", "D", "d", "enter"],
  );
  assert.equal(wide.value, "skip");
  const [summary, , detail] = frames(wide.drawn).map((rows) => rows.join("\n"));
  assert.match(
    summary,
    /◢◣ +Deploy to Vercel[\s\S]*demo-abcd[\s\S]*Production/,
  );
  assert.match(summary, /▌ Deploy +Skip +Stop here[\s\S]*D command/);
  assert.doesNotMatch(summary, /vercel deploy|Run this step|of \d+ complete/);
  assert.match(detail, /vercel deploy --scope team_demo/);
  const small = await drive(() => stepAction(action), ["enter"], 40, 16);
  assert.equal(small.value, "run");
  const [first] = frames(small.drawn);
  assert.match(first.join("\n"), /▲ Deploy to Vercel[\s\S]*Production/);
  assert.ok(first.length < 16 && first.every((line) => width(line) <= 40));
});

test("setup preview supports back, command details, scroll and exit without approving anything", async () => {
  const { previewSetup } = await import("../src/tui/prompt.ts");
  const steps = [
    { id: "neon", ...neonAction.step },
    {
      id: "stripe-catalog",
      title: "Stripe prices",
      facts: [
        ["Pro", "$4.99 / month"],
        ["Team", "$19.99 / month"],
      ],
      command: Array.from(
        { length: 12 },
        (_, i) => `stripe prices list --lookup-keys plan_${i}`,
      ),
    },
    {
      id: "gateway-models",
      title: "AI Gateway",
      facts: [
        ["Primary", "example-model"],
        ...Array.from({ length: 4 }, (_, i) => ["Fallback", `model-${i}`]),
      ],
    },
  ];
  const { drawn } = await drive(
    () => previewSetup("demo", steps),
    ["right", "d", "down", "left", "enter", "right", "\u001b"],
    80,
    20,
  );
  const views = frames(drawn).map((rows) => rows.join("\n"));
  const [neon, prices, commands, scrolled, back, again, gateway] = views;
  assert.equal(neon.split("\n").length, gateway.split("\n").length);
  assert.equal(prices.split("\n").length, gateway.split("\n").length);
  assert.match(
    neon,
    /▲ demo +\/ +Dry run[\s\S]*1 \/ 3[\s\S]*❯ Marketplace +Provision a Neon Postgres database[\s\S]*Browser approval/,
  );
  assert.doesNotMatch(neon, /[╭╮╰╯]/);
  assert.match(prices, /❯ Payments/);
  assert.match(prices, /2 \/ 3[\s\S]*Pro +\$4.99[\s\S]*Team +\$19.99/);
  assert.doesNotMatch(prices, /stripe prices list|Neon/);
  assert.match(commands, /stripe prices list[\s\S]*D summary/);
  assert.match(commands, /↑↓ 1–/);
  assert.match(scrolled, /↑↓ 2–/);
  assert.doesNotMatch(commands, /❯ Payments/);
  assert.equal(back, neon);
  assert.equal(again, prices);
  assert.match(gateway, /3 \/ 3[\s\S]*Finish ↵/);
  assert.match(gateway, /Fallback +model-3/);
  assert.doesNotMatch(gateway, /D commands/);
  assert.doesNotMatch(drawn, /Run this step|Stop here|vercel install|Skip/);
  const small = await drive(
    () => previewSetup("demo", steps),
    ["enter", "D", ...Array(25).fill("down"), "q"],
    40,
    16,
  );
  for (const rows of frames(small.drawn)) {
    assert.ok(rows.length < 16, rows.join("\n"));
    assert.ok(
      rows.every((line) => width(line) <= 40),
      rows.join("\n"),
    );
    assert.match(rows.join("\n"), /Esc exit/);
  }
  assert.match(frames(small.drawn).at(-1).join("\n"), /plan_11/);
  const narrow = await drive(
    () => previewSetup("demo", steps),
    ["right", "right", "q"],
    40,
    24,
  );
  const heights = frames(narrow.drawn).map((rows) => rows.length);
  assert.equal(new Set(heights).size, 1);
});

test("preview reflows the section list without losing the current step or the project", async () => {
  const { previewSetup } = await import("../src/tui/prompt.ts");
  const steps = [
    { id: "neon", title: "Set up Neon Postgres" },
    {
      id: "env-upload",
      title: "Store deployment secrets",
      facts: [
        ["Project", "my-startup-mx4h"],
        ["Save to", "Production"],
      ],
    },
    { id: "deploy", title: "Deploy to Vercel" },
  ];
  const { drawn } = await drive(
    () => previewSetup("my-startup-mx4h", steps),
    ["right", 40, 80, "q"],
  );
  const [, wide, narrow, restored] = frames(drawn).map((rows) =>
    rows.join("\n"),
  );
  assert.equal(wide, restored);
  assert.match(wide, /❯ Deployment/);
  assert.doesNotMatch(narrow, /❯ Deployment|Neon|Database/);
  for (const frame of [wide, narrow]) {
    assert.match(
      frame,
      /2 \/ 3[\s\S]*Store deployment secrets[\s\S]*Production/,
    );
    assert.equal(frame.match(/my-startup-mx4h/g)?.length, 1);
  }
  assert.ok(narrow.split("\n").every((line) => width(line) <= 40));
});
