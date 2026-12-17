import { existsSync } from "node:fs";
import { join } from "node:path";
import { ResolveError } from "@ai-startup/feature-kit";
import { json, stateFile, unique } from "../engine/add.ts";
import { Changes, projectPath } from "../engine/changes.ts";
import { cliCommand, run } from "../setup/process.ts";
import { failure, info, line, log, warn, withProgress } from "../tui/output.ts";
import { confirm } from "../tui/prompt.ts";

const official = "https://eve.dev/r/registry.json";
// The generated Next.js dashboard already owns the web channel.
const itemName =
  /^(?!channel\/web(?:-|$))(connection|extension|channel)\/[a-z0-9][a-z0-9_-]*$/;
export interface EveItem {
  id: string;
  name: string;
  description: string;
  targets: string[];
  env: string[];
  setup: boolean;
}

let cache: EveItem[] | undefined;

// Read the official public index only on request. It is also available during
// create, before the destination has a package.json or a local Eve binary.
export async function eveCatalog(): Promise<EveItem[]> {
  if (cache) return cache;
  try {
    const response = await fetch(official, {
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error();
    const { items } = (await response.json()) as {
      items: Array<{
        name: string;
        title?: string;
        description?: string;
        files?: { target?: string }[];
        envVars?: Record<string, string>;
        meta?: { eve?: { setup?: unknown } };
      }>;
    };
    const clean = (value: string) => value.replace(/\p{Cc}/gu, " ").trim();
    const entries = items
      .filter((item) => itemName.test(item.name))
      .map((item) => ({
        id: item.name,
        name: clean(item.title || item.name),
        description: clean(item.description ?? ""),
        targets: (item.files ?? []).flatMap((file) =>
          file.target ? [file.target] : [],
        ),
        env: Object.keys(item.envVars ?? {}).filter((key) =>
          /^[A-Z0-9_]+$/.test(key),
        ),
        setup: Boolean(item.meta?.eve?.setup),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (!entries.length) throw new Error();
    cache = entries;
    return entries;
  } catch {
    throw new ResolveError(
      `Could not load Eve connections, channels and extensions from ${official}. Check your connection and retry.`,
    );
  }
}

export function validateEve(ids: string[], connections: string[]) {
  for (const id of ids) {
    if (!itemName.test(id))
      throw new ResolveError(
        `Invalid Eve item "${id}". Use connection/<name>, channel/<name> or extension/<name> from list --registry.`,
      );
    if (id.startsWith("connection/") && connections.includes(id.slice(11)))
      throw new ResolveError(
        `Choose either the per-user ${id.slice(11)} integration or ${id}. Both use the same agent name.`,
      );
  }
}

const slack = "channel/slack";
const channelFile = "agent/channels/slack.ts";

type EveAction = EveItem | { id: typeof slack; resume: true };

export async function prepareEve(
  root: string,
  ids: string[],
  pending: string[] = [],
): Promise<EveAction[]> {
  const resume = (id: string) => id === slack && pending.includes(id);
  const catalog = ids.some((id) => !resume(id))
    ? await withProgress("Checking the Eve registry", eveCatalog())
    : [];
  const claimed = new Set<string>();
  return ids.map((id): EveAction => {
    if (resume(id)) return { id: slack, resume: true };
    const item = catalog.find((entry) => entry.id === id);
    if (!item)
      throw new ResolveError(
        `Unknown Eve item "${id}". See ai-startup list --registry.`,
      );
    // Eve writes this file during setup, so it isn't listed in the registry.
    const targets =
      id === slack ? unique([...item.targets, channelFile]) : item.targets;
    for (const target of targets) {
      if (claimed.has(target) || existsSync(projectPath(root, target)))
        throw new ResolveError(
          `Cannot install ${id}. ${target} is already in use.`,
        );
      claimed.add(target);
    }
    return item;
  });
}

export function resumeEve(root: string, ids: string[]) {
  if (!ids.length) return;
  warn("Eve items still need installation.");
  line(cliCommand(["add", "--dir", root, "--eve", ids.join(",")]));
}

export function pendingSlack(root: string) {
  const metadata = JSON.parse(new Changes(root).read(stateFile));
  return metadata.pendingEve?.includes(slack) === true;
}

function recordItem(root: string, id: string, pending = false) {
  const changes = new Changes(root);
  const metadata = JSON.parse(changes.read(stateFile));
  if (pending)
    metadata.pendingEve = unique([...(metadata.pendingEve ?? []), id]);
  else {
    metadata.eve = unique([...(metadata.eve ?? []), id]);
    if (metadata.pendingEve) {
      metadata.pendingEve = metadata.pendingEve.filter(
        (item: string) => item !== id,
      );
      if (!metadata.pendingEve.length) delete metadata.pendingEve;
    }
  }
  changes.update(stateFile, json(metadata));
  changes.commit();
}

export function eveInstallArgs(id: string, interactive: boolean) {
  // Slack has no registry file. Eve creates its channel only after authorization.
  return [
    "add",
    id,
    ...(interactive && id !== slack
      ? []
      : ["--non-interactive", "--skip-setup"]),
  ];
}

function hasSlackChannel(root: string) {
  const source = new Changes(root).read(channelFile, "");
  return (
    source.includes("eve/channels/slack") && /\bslackChannel\s*\(/.test(source)
  );
}

async function finishSlack(root: string, interactive: boolean) {
  if (
    interactive &&
    (await confirm({
      message:
        "Set up Slack now? You may need to approve the app in your browser.",
      initialValue: true,
      yesLabel: "Set up Slack",
      noLabel: "Later",
    }))
  ) {
    for (;;) {
      const args = ["add", slack, "--skip-install"];
      log(`eve ${args.join(" ")}`);
      const result = await run(
        join(root, "node_modules", ".bin", "eve"),
        args,
        { cwd: root, interactive: true },
      );
      if (result.code === 0 && hasSlackChannel(root)) {
        recordItem(root, slack);
        return;
      }
      if (
        result.cancelled ||
        !(await confirm({
          message:
            "Slack setup didn’t finish. Retry just the authorization step?",
          initialValue: false,
          yesLabel: "Retry Slack",
          noLabel: "Leave pending",
        }))
      )
        break;
    }
  }
  warn(
    "Slack is awaiting authorization.",
    "Your project and dependencies are intact. Resume Slack separately without reinstalling.",
  );
  if (interactive) line(cliCommand(["add", "--dir", root, slack]));
  else {
    info(
      "If the user wants to connect Slack, the agent can resume from the project directory.",
    );
    line(
      "node_modules/.bin/eve add channel/slack --skip-install --non-interactive",
    );
  }
}

export async function installEve(
  root: string,
  items: EveAction[],
  interactive: boolean,
) {
  for (const [index, item] of items.entries()) {
    if ("resume" in item) {
      // A coding agent can complete Eve's headless setup between runs.
      if (!interactive && hasSlackChannel(root)) recordItem(root, slack);
      else await finishSlack(root, interactive);
      continue;
    }
    const isSlack = item.id === slack;
    const argv = eveInstallArgs(item.id, interactive);
    log(`eve ${argv.join(" ")}`);
    const prompts = interactive && !isSlack;
    const install = run(join(root, "node_modules", ".bin", "eve"), argv, {
      cwd: root,
      interactive: prompts,
      timeoutMs: prompts ? undefined : 15 * 60_000,
    });
    const result = await (prompts
      ? install
      : withProgress(`Installing ${item.name}`, install));
    if (
      result.code !== 0 ||
      !item.targets.every((path) => existsSync(projectPath(root, path)))
    ) {
      failure(
        `Eve did not finish installing ${item.id}. Check its files before retrying.`,
      );
      resumeEve(
        root,
        items.slice(index).map((entry) => entry.id),
      );
      return result.cancelled ? 130 : 1;
    }
    if (isSlack) {
      recordItem(root, slack, true);
      await finishSlack(root, interactive);
      continue;
    }
    if (
      !interactive &&
      item.id.startsWith("channel/") &&
      item.setup &&
      !item.targets.length
    ) {
      warn(`${item.id} is awaiting authorization.`);
      line(cliCommand(["add", "--dir", root, item.id]));
      continue;
    }
    recordItem(root, item.id);
    if (item.env.length)
      info(`Check ${item.env.join(", ")} in .env.local for ${item.id}.`);
    if (item.setup && !interactive)
      info(
        `Setup pending for ${item.id}. Eve can resume with eve add ${item.id} --skip-install --non-interactive.`,
      );
  }
  return 0;
}
