// `ai-startup setup` — the walkthrough on its own, for a project that already
// exists. Safe to run repeatedly: every step checks the real state first.

import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { ArgError, flagBool, flagString, type ParsedArgs } from "../args.ts";
import { sendChildOutputToStderr } from "../setup/process.ts";
import {
  printOutcomes,
  readProjectState,
  runWalkthrough,
  setupIncomplete,
} from "../setup/walkthrough.ts";
import { failure, intro, log, narrateToStderr, outro } from "../tui/output.ts";
import { isInteractive, setPromptStreams } from "../tui/prompt.ts";

export async function setupCommand(args: ParsedArgs): Promise<number> {
  const agent = flagBool(args, "agent") === true;
  const asJson = agent || flagBool(args, "json") === true;
  if (asJson) {
    narrateToStderr();
    sendChildOutputToStderr();
    setPromptStreams({ input: process.stdin, output: process.stderr });
  }

  const assumeYes = agent || flagBool(args, "yes") === true;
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

  let oauthFile = flagString(args, "oauth-file");
  if (oauthFile !== undefined) {
    try {
      oauthFile = realpathSync(oauthFile);
      const path = relative(realpathSync(root), oauthFile);
      if (
        (!isAbsolute(path) && !path.startsWith(`..${sep}`)) ||
        !oauthFile.endsWith(".json") ||
        !statSync(oauthFile).isFile()
      )
        throw new Error();
    } catch {
      throw new ArgError(
        "Choose an OAuth client JSON file outside the project.",
      );
    }
  }

  if (assumeYes || !isInteractive()) intro("setup", state.projectName);
  if (agent && !dryRun)
    log("Agent-led setup. Browser approvals stay with you.");
  else if (!dryRun && assumeYes)
    log("Running setup without prompts. Services may incur charges.");

  const outcomes = await runWalkthrough({
    verbose: flagBool(args, "verbose") === true,
    state,
    agent: agent
      ? {
          open: Boolean(flagBool(args, "open")),
          wait: Boolean(flagBool(args, "wait")),
          allowDeploy: Boolean(flagBool(args, "allow-deploy")),
          allowLiveStripe: Boolean(flagBool(args, "allow-live-stripe")),
          oauthFile,
        }
      : undefined,
    assumeYes,
    dryRun,
  });
  if (!agent) printOutcomes(outcomes, state, dryRun);

  const incomplete = setupIncomplete(outcomes);
  const waiting = outcomes.find((step) => step.status === "waiting");
  const internal = state.features.includes("internal");
  const paused = outcomes.some((step) => step.status === "stopped");
  const schema = outcomes.find((step) => step.id === "db-push");
  const gateway = outcomes.find((step) => step.id === "gateway-models");
  const deployment = outcomes.find((step) => step.id === "deploy");
  const localAssistant =
    gateway?.status === "failed" || schema?.status === "failed"
      ? "blocked"
      : (schema?.status === "done" || schema?.status === "already") &&
          gateway?.status === "done"
        ? "ready"
        : "unverified";
  const status = () => {
    if (incomplete) return "failed";
    if (waiting)
      return waiting.action?.kind === "agent"
        ? "needs_agent"
        : "waiting_for_user";
    if (dryRun) return "preview";
    return paused ? "paused" : "complete";
  };
  if (asJson) {
    writeJson({
      ok: !incomplete && !waiting && !paused,
      status: agent ? status() : undefined,
      step: waiting?.id,
      action: waiting?.action,
      onboarding:
        agent && internal && status() === "complete"
          ? {
              id: "workspace-owner",
              status: "unverified",
              instructions:
                "For a new workspace, confirm the owner email and matching database, then use ai-startup owner to open private sign-up.",
            }
          : undefined,
      root,
      projectName: state.projectName,
      dryRun,
      assistant:
        dryRun || !state.features.includes("eve-agent")
          ? undefined
          : { local: localAssistant, deployed: deployment?.readiness },
      outcomes,
    });
  }
  if (incomplete) {
    outro("Setup is incomplete.");
    return 1;
  }
  if (dryRun && isInteractive() && !assumeYes) {
    outro("Preview closed. Nothing changed.");
    return 0;
  }
  if (paused || waiting) {
    outro("Setup paused.");
    return 0;
  }
  if (!dryRun && internal && !agent)
    log(
      `For a new workspace, run ${state.packageManager} run workspace:owner from the project directory to invite the owner.`,
    );
  if (!dryRun && !agent && gateway)
    log(
      localAssistant === "ready"
        ? "Local assistant ready."
        : "Local assistant access unverified. Run doctor to check it.",
    );
  outro(dryRun ? "Setup preview finished." : "Setup finished.");
  return 0;
}

function writeJson(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
