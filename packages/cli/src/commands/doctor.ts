import { resolve } from "node:path";
import { flagBool, type ParsedArgs } from "../args.ts";
import { promptVercelAccount } from "../setup/account.ts";
import {
  databaseIssue,
  dependenciesInstalled,
  hasProbe,
  probeDatabase,
  probeHint,
} from "../setup/database.ts";
import { syncDevelopment } from "../setup/environment.ts";
import {
  formatCommand,
  run,
  sendChildOutputToStderr,
  which,
} from "../setup/process.ts";
import { lockSetup, Progress, SetupError } from "../setup/progress.ts";
import {
  hostedReadiness,
  hostedReadinessDetail,
  localGateway,
} from "../setup/readiness.ts";
import { readLocalEnv } from "../setup/stripe.ts";
import {
  deploymentReady,
  projectIssue,
  readProjectLink,
  vercelCompatibility,
  vercelInstalled,
  whoami,
} from "../setup/vercel.ts";
import { readProjectState, resumeCommand } from "../setup/walkthrough.ts";
import {
  diagnostic,
  info,
  intro,
  log,
  narrateToStderr,
  outro,
} from "../tui/output.ts";
import {
  confirm,
  isInteractive,
  PromptCancelledError,
  setPromptStreams,
} from "../tui/prompt.ts";

type Status = "pass" | "fail" | "warning";
interface Check {
  name: string;
  status: Status;
  detail: string;
}

export async function doctorCommand(args: ParsedArgs) {
  const root = resolve(args.positional[0] ?? ".");
  const json = flagBool(args, "json");
  const fix = flagBool(args, "fix");
  if (json) {
    narrateToStderr();
    sendChildOutputToStderr();
    setPromptStreams({ input: process.stdin, output: process.stderr });
  }
  const state = readProjectState(root);
  const checks: Check[] = [];
  function report(name: string, status: Status, detail: string) {
    checks.push({ name, status, detail });
    diagnostic(name, status, detail);
  }
  const ask = async (message: string) =>
    Boolean(fix) && (await confirm({ message, initialValue: false }));
  let release: (() => void) | undefined;
  try {
    if (!state)
      throw new SetupError(
        "Choose a generated project containing .ai-startup.json.",
      );
    if (
      fix &&
      (!isInteractive() || flagBool(args, "yes") || flagBool(args, "dry-run"))
    )
      throw new SetupError(
        "doctor --fix needs an interactive terminal to confirm each repair.",
      );
    if (fix) release = lockSetup(root);
    const progress = new Progress(root);
    intro("doctor", state.projectName);
    report(
      "Node.js",
      Number.parseInt(process.versions.node, 10) >= 24 ? "pass" : "warning",
      `${process.version} · app requires Node.js 24 or newer`,
    );
    const manager = state.packageManager;
    const managerInstalled = Boolean(which(manager));
    report(
      manager,
      managerInstalled ? "pass" : "fail",
      managerInstalled ? "Available" : `Install ${manager} to continue`,
    );
    if (
      managerInstalled &&
      !dependenciesInstalled(root) &&
      (await ask(`Run ${formatCommand(manager, ["install"])} in this app?`))
    ) {
      await run(manager, ["install"], {
        cwd: root,
        timeoutMs: 900000,
        interactive: true,
      });
    }
    const installed = dependenciesInstalled(root);
    report(
      "Dependencies",
      installed ? "pass" : "fail",
      installed ? "Installed" : `Run ${manager} install`,
    );
    const compatible = vercelInstalled() && (await vercelCompatibility(root));
    report(
      "Vercel CLI",
      compatible ? "pass" : "fail",
      compatible ? "Available" : "Install or update Vercel CLI",
    );
    let account = compatible ? await whoami(root) : null;
    if (compatible && fix && account === null) {
      await promptVercelAccount(root);
      account = await whoami(root);
    }
    if (compatible)
      report(
        "Vercel account",
        account ? "pass" : "fail",
        account ??
          (account === null
            ? "Resume setup to sign in or create a Vercel account"
            : "Check connectivity and Vercel CLI authentication"),
      );
    const link = readProjectLink(root);
    const same =
      link &&
      (!progress.data.project ||
        progress.data.project === `${link.orgId}/${link.projectId}`);
    const linked = Boolean(
      account && same && !(await projectIssue(root, link, false)),
    );
    report(
      "Vercel project",
      linked ? "pass" : "fail",
      linked
        ? (link?.projectName ?? "Verified")
        : "Check the team and project link",
    );
    if (linked && link) {
      const issue = await projectIssue(root, link);
      report(
        "Git deployment",
        issue ? "fail" : "pass",
        issue ?? "No root mismatch detected",
      );
      if (await ask("Refresh .env.local from Vercel Development?")) {
        if (!(await syncDevelopment(root, link)))
          report("Environment pull", "fail", "Kept .env.local unchanged");
        else info("Updated .env.local");
      }
    }
    const env = readLocalEnv(root);
    const issue = databaseIssue(env, hasProbe(root));
    report(
      "Development environment",
      issue ? "fail" : "pass",
      issue ?? "Database settings present",
    );
    if (!issue && installed) {
      if (hasProbe(root)) {
        const probe = await probeDatabase(root, env);
        report(
          "Database",
          probe === "ready" ? "pass" : "fail",
          probeHint[probe],
        );
      } else
        report(
          "Database",
          "warning",
          "This older starter has no read-only schema check",
        );
    }
    if (state.features.includes("eve-agent")) {
      const gateway = await localGateway(root);
      report(
        "Local assistant · AI Gateway",
        gateway.status === "ready"
          ? "pass"
          : gateway.status === "blocked"
            ? "fail"
            : "warning",
        gateway.status === "ready"
          ? "Primary model access verified"
          : gateway.status === "blocked"
            ? "Check model access and billing in AI Gateway"
            : (("reason" in gateway ? gateway.reason : undefined) ??
              "Model access unverified"),
      );
    }
    const deployed = progress.data.deployment;
    if (deployed && linked && link) {
      const ready = await deploymentReady(root, link, deployed);
      report(
        "Deployment",
        ready ? "pass" : "fail",
        ready ? "Ready" : "Check the previous deployment in Vercel",
      );
      if (ready && state.features.includes("eve-agent")) {
        const assistant = await hostedReadiness(root, link, deployed);
        report(
          "Deployed assistant",
          assistant.status === "ready"
            ? "pass"
            : assistant.status === "blocked"
              ? "fail"
              : "warning",
          hostedReadinessDetail(assistant),
        );
      }
    } else if (state.features.includes("deploy"))
      report("Deployment", "warning", "No verified deployment recorded");
    for (const id of progress.data.pending) {
      if (
        linked &&
        id !== "db-push" &&
        (await ask(
          "Have you verified " +
            id +
            " did not complete? Allow the next setup to retry it?",
        ))
      ) {
        if (id === "deploy") delete progress.data.deployment;
        progress.data.steps[id] = "retry";
        progress.clear(id);
        report(id, "warning", "Local retry enabled. No remote operation ran.");
      } else
        report(
          id,
          "fail",
          id === "db-push"
            ? "Review the database before resuming setup"
            : "Verify the operation with the provider before retrying",
        );
    }
  } catch (error) {
    if (error instanceof PromptCancelledError) throw error;
    report(
      "Diagnostics",
      "fail",
      error instanceof SetupError
        ? error.message
        : "Could not complete checks. Verify the project and file permissions.",
    );
  } finally {
    release?.();
  }
  const issues = checks.filter((check) => check.status === "fail").length;
  if (issues && state) log(`Resume with ${resumeCommand(root)}`);
  outro(
    issues
      ? `${issues} check${issues === 1 ? "" : "s"} failed.`
      : "No blocking issues found.",
  );
  if (json)
    process.stdout.write(
      `${JSON.stringify({ ok: !issues, root, checks }, null, 2)}\n`,
    );
  return issues ? 1 : 0;
}
