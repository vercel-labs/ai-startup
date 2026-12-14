// `ai-startup setup` — the walkthrough on its own, for a project that already
// exists. Safe to run repeatedly: every step checks the real state first.

import { resolve } from "node:path";
import { flagBool, type ParsedArgs } from "../args.ts";
import { sendChildOutputToStderr } from "../setup/process.ts";
import {
  printOutcomes,
  readProjectState,
  runWalkthrough,
} from "../setup/walkthrough.ts";
import { failure, intro, log, narrateToStderr, outro } from "../tui/output.ts";
import { isInteractive, setPromptStreams } from "../tui/prompt.ts";

export async function setupCommand(args: ParsedArgs): Promise<number> {
  const asJson = flagBool(args, "json") === true;
  if (asJson) {
    narrateToStderr();
    sendChildOutputToStderr();
    setPromptStreams({ input: process.stdin, output: process.stderr });
  }

  const assumeYes = flagBool(args, "yes") === true;
  const dryRun = flagBool(args, "dry-run") === true;
  const root = resolve(process.cwd(), args.positional[0] ?? ".");
  const state = readProjectState(root);
  if (!state) {
    failure(
      "No .ai-startup.json here.",
      `Run this from a directory created by ai-startup, or pass the path: \`npx ai-startup setup ./my-startup\`. Looked in ${root}.`,
    );
    if (asJson) {
      writeJson({ ok: false, root, error: "not-an-ai-startup-project" });
    }
    return 1;
  }
  if (!isInteractive() && !assumeYes && !dryRun) {
    failure(
      "Setup needs a terminal to ask in. Pass --yes to run every step without asking, or --dry-run to list them.",
    );
    if (asJson) writeJson({ ok: false, root, error: "no-terminal" });
    return 1;
  }

  intro(
    "ai-startup",
    "Each step shows the exact command before it runs. Skip anything you want to handle yourself; nothing is provisioned without you saying yes to that command.",
    { meta: `setup · ${state.projectName} · ${root}` },
  );

  const outcomes = await runWalkthrough({
    state,
    assumeYes,
    dryRun,
  });
  printOutcomes(outcomes);

  const failed = outcomes.filter((outcome) => outcome.status === "failed");
  if (asJson) {
    writeJson({
      ok: failed.length === 0,
      root,
      projectName: state.projectName,
      dryRun,
      outcomes,
    });
  }
  if (failed.length > 0) {
    log(
      "Fix the failures above and run this again; completed steps are detected and skipped.",
    );
    outro("Setup finished with failures.");
    return 1;
  }
  outro("Setup finished.");
  return 0;
}

function writeJson(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
