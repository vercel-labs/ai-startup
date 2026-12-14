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
  text,
} = await import("../src/tui/prompt.ts");

const KEYS = {
  enter: "\r",
  space: " ",
  down: "\u001B[B",
  up: "\u001B[A",
  "ctrl-c": "\u0003",
};

const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));

/**
 * Runs one prompt against fake streams, typing `keys` once it has painted.
 * Returns the prompt's value and everything it drew. A prompt that never
 * settles is a bug, so this fails rather than hanging the suite.
 */
async function drive(open, keys) {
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
      input.write(KEYS[key] ?? key);
      await tick();
    }
    const result = await Promise.race([
      settled,
      tick(2000).then(() => ({
        error: new Error(`prompt never settled. Drew:\n${drawn}`),
      })),
    ]);
    if (result.error) throw result.error;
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
    ["down", "enter"],
  );
  // The first paint writes only "erase below", so the frame it drew is what
  // sits between that and the cursor-up the second paint opens with.
  const erased = drawn.indexOf("\u001B[0J") + "\u001B[0J".length;
  const [, cleared] = /\u001B\[(\d+)A/.exec(drawn);
  const firstFrame = drawn.slice(erased, drawn.search(/\u001B\[\d+A/));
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
