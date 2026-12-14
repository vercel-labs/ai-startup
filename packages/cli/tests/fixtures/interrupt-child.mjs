// Stands in for `vercel connect create` waiting on a browser: an interactive
// child that outlives the user's patience. The parent must survive the Ctrl+C
// that stops it, so the walkthrough can offer to skip or retry.

import { run } from "../../src/setup/process.ts";

const result = await run(
  process.execPath,
  ["-e", "setTimeout(() => {}, 60_000)"],
  {
    cwd: process.cwd(),
    interactive: true,
  },
);

// Reaching this line at all is the point: the signal did not take us with it.
process.stdout.write(`${JSON.stringify({ survived: true, ...result })}\n`);
