// Group the plan for display only. The walkthrough still owns execution order,
// approvals and the per-step checkpoints used when resuming setup.
import { connections } from "../catalog/connections.ts";
import type { PlannedSetupStep } from "../engine/plan.ts";
import type { StepOutcome } from "../setup/walkthrough.ts";
import { bold, dim, inverse, S, unicodeEnabled, width } from "./ansi.ts";
import { align, masthead, pad, type Row, wrapPlain } from "./layout.ts";

export interface SetupReview {
  name: string;
  steps: PlannedSetupStep[];
  status?: string[];
  dryRun?: boolean;
}

export interface SetupProgress {
  review: SetupReview;
  outcomes: StepOutcome[];
  active?: string;
}

function group(id: string) {
  // Install both providers before syncing their development credentials.
  if (id === "neon" || id === "stripe-install") return "Marketplace";
  if (id.startsWith("stripe-")) return "Payments";
  if (id.startsWith("connect:") || id.startsWith("attach:"))
    return "Integrations";
  if (id === "env-pull" || id === "db-push") return "Database";
  if (id === "gateway-models") return "AI models";
  // Deployment has its own final approval after the app is configured.
  if (id === "env-upload" || id === "deploy") return "Deployment";
  if (["preflight", "vercel-link", "dependencies"].includes(id))
    return "Vercel project";
  return "Setup";
}

function service(id: string) {
  if (id === "neon") return "Neon";
  if (id === "stripe-install") return "Stripe";
  const slug = id.slice("connect:".length);
  return connections[slug]?.name ?? slug;
}

function header(size: number, count = "") {
  const title = `${masthead(size)}  /  Setup`;
  const label = width(title) + width(count) + 2 <= size ? title : bold("Setup");
  return [
    ...(count && width(label) + count.length + 1 > size
      ? wrapPlain(count, size)
      : [count ? align(label, count, size) : label]),
    S.connect.repeat(size),
  ];
}

function checklist(
  review: SetupReview,
  size: number,
  progress?: SetupProgress,
) {
  const { steps, name } = review;
  const labels = new Set(steps.map((step) => group(step.id)));
  labels.delete("Deployment");
  const providers: Record<string, string> = {
    "Vercel project": name,
    Marketplace: steps
      .filter((step) => group(step.id) === "Marketplace")
      .map((step) => service(step.id))
      .join(", "),
    Database: "Development schema",
    Payments: "Stripe prices and webhooks",
    "AI models": "AI Gateway",
    Integrations: steps
      .filter((step) => step.id.startsWith("connect:"))
      .map((step) => service(step.id))
      .join(", "),
  };
  let complete = 0;
  const rows = [...labels].flatMap((label) => {
    const matching =
      progress?.outcomes.filter((item) => group(item.id) === label) ?? [];
    const active = progress?.active && group(progress.active) === label;
    const done = steps
      .filter((step) => group(step.id) === label)
      .every((step) =>
        matching.some(
          (item) =>
            item.id === step.id &&
            (item.status === "done" || item.status === "already"),
        ),
      );
    const issue = matching.find(
      (item) => item.status === "failed" || item.status === "blocked",
    );
    const pending = matching.find(
      (item) => item.status !== "done" && item.status !== "already",
    );
    let mark: string = S.checkOff;
    let detail = providers[label] ?? "";
    if (active) {
      mark = S.pointer;
    } else if (issue || pending) {
      mark = issue ? S.failure : S.skipped;
      detail = issue
        ? "Needs attention"
        : pending?.status === "skipped"
          ? "Skipped"
          : "Paused";
    } else if (done) {
      mark = S.checkOn;
      complete++;
    } else if (matching.length) {
      detail = `${detail} · In progress`;
    }
    const title = `${mark}  ${label}`;
    if (review.dryRun) {
      const column = size >= 40 ? 20 : 16;
      if (size - column < 14)
        return [
          ...wrapPlain(label, size).map(dim),
          ...wrapPlain(detail, size - 2).map((part) => `  ${part}`),
        ];
      return wrapPlain(detail, size - column).map(
        (part, i) => pad(i ? "" : dim(label), column) + part,
      );
    }
    const line = size >= 33 ? pad(title, 21) + detail : `${title}  ${detail}`;
    return wrapPlain(line, size).map((part) => (active ? bold(part) : part));
  });
  return { rows, count: `${complete} of ${labels.size} complete` };
}

export function setupReviewRows(
  review: SetupReview,
  size: number,
  expanded: boolean,
) {
  const rows = review.dryRun
    ? [
        size >= 22 ? align(masthead(size), "Dry run", size) : bold("Dry run"),
        dim(S.connect.repeat(size)),
        "",
      ]
    : [...header(size), ""];
  if (expanded) {
    for (const step of review.steps) {
      const note =
        step.interactive || step.id.startsWith("connect:")
          ? " · Browser approval"
          : step.id === "deploy"
            ? " · First deploy may go to Production"
            : "";
      rows.push(
        ...wrapPlain(step.title + note, size - 2).map(
          (part, i) => `${i ? " " : S.arrow} ${part}`,
        ),
      );
    }
    return rows;
  }
  if (review.status?.length)
    rows.push(
      ...wrapPlain(
        review.status.map((item) => `${S.checkOn} ${item}`).join("   "),
        size,
      ),
      "",
    );
  rows.push(...checklist(review, size).rows, "");
  if (review.dryRun) {
    rows.push(
      ...wrapPlain("Preview only. No files or services will change.", size),
    );
    return rows;
  }
  const approvals = review.steps
    .filter((step) => step.interactive)
    .map((step) => service(step.id));
  if (approvals.length)
    rows.push(...wrapPlain(`Browser approval · ${approvals.join(", ")}`, size));
  rows.push(...wrapPlain("Some services may incur charges.", size));
  if (review.steps.some((step) => step.id === "deploy"))
    rows.push(...wrapPlain("The first deployment may go to Production.", size));
  return rows;
}

export function setupProgressRows(
  progress: SetupProgress,
  size: number,
  available: number,
) {
  const { rows, count } = checklist(progress.review, size, progress);
  const active = progress.active && group(progress.active);
  const title = active === "Deployment" ? "Deployment" : count;
  const full = [...header(size, title), "", ...rows];
  if (full.length <= available) return full;
  const compact = wrapPlain(active ? `${active} · ${count}` : count, size);
  return compact.length <= available ? compact.map(bold) : [];
}

export interface SetupAction {
  title: string;
  detail?: string;
  aside?: string;
  command?: string | readonly string[];
  browser?: boolean;
  deployProject?: string;
  facts?: Row[];
  collapseCommands?: boolean;
  extra?: string;
}

// Each option starts a new wrapping unit, so a scope or name stays with
// its flag whenever the pair fits on an empty line.
function commandRows(command: string, size: number) {
  const rail = unicodeEnabled ? "│" : "|";
  const lines: string[] = [];
  let line = "";
  for (const unit of command.split(/ (?=--?[a-zA-Z])/)) {
    const available = size - (lines.length ? 4 : 2);
    if (line && width(line) + width(unit) + 1 <= available) {
      line += ` ${unit}`;
      continue;
    }
    if (line) lines.push(line);
    const parts = wrapPlain(
      unit,
      size - (lines.length || width(unit) > size - 2 ? 4 : 2),
    );
    line = parts.pop() ?? "";
    lines.push(...parts);
  }
  if (line) lines.push(line);
  return lines.map((part, index) => `${rail}${index ? "   " : " "}${part}`);
}

// Keep the project and the Production warning visible even on a small terminal.
export function vercelRows(
  title: string,
  project: string,
  size: number,
  detail?: string,
) {
  const large = size >= 50 && unicodeEnabled;
  const logo = ["    ◢◣", "   ◢██◣", "  ◢████◣", " ◢██████◣", "◢████████◣"];
  const space = large ? size - 12 : size;
  const lines = [
    ...wrapPlain(!large && unicodeEnabled ? `▲ ${title}` : title, space).map(
      bold,
    ),
    ...wrapPlain(project, space),
    ...(detail ? ["", ...wrapPlain(detail, space)] : []),
  ];
  if (!large) return lines;
  if (lines.length < 4) lines.unshift("");
  return Array.from({ length: Math.max(lines.length, logo.length) }, (_, i) =>
    (pad(logo[i] ?? "", 12) + (lines[i] ?? "")).trimEnd(),
  );
}

function factRows(facts: Row[], size: number, label: (key: string) => string) {
  const rows: string[] = [];
  const column = Math.max(...facts.map(([label]) => width(label))) + 4;
  for (const [key, value] of facts) {
    const longValue = !value.includes(" ") && width(value) > size - column;
    if (size - column < 16 || longValue) {
      rows.push(
        label(key),
        ...wrapPlain(value, size - 2).map((part) => `  ${part}`),
      );
      continue;
    }
    rows.push(
      ...wrapPlain(value, size - column).map(
        (part, i) => pad(i === 0 ? label(key) : "", column) + part,
      ),
    );
  }
  return rows;
}

function actionSummary(step: SetupAction, size: number, preview = false) {
  const rows = step.deployProject
    ? vercelRows(step.title, step.deployProject, size, step.detail)
    : wrapPlain(step.title, size).map(bold);
  if (step.browser) {
    const badge = "Browser approval";
    if (width(step.title) + badge.length + 2 <= size)
      rows[0] = align(bold(step.title), preview ? dim(badge) : badge, size);
    else {
      const lines = wrapPlain(badge, size);
      rows.push(...(preview ? lines.map(dim) : lines));
    }
  }
  if (!step.deployProject && step.detail)
    rows.push(...wrapPlain(step.detail, size));
  if (step.aside) rows.push(...wrapPlain(step.aside, size).map(bold));
  if (step.facts?.length)
    rows.push("", ...factRows(step.facts, size, preview ? dim : bold));
  return rows;
}

export function setupActionRows(
  step: SetupAction,
  size: number,
  expanded = false,
) {
  const rows = actionSummary(step, size);
  if (step.command && (!step.collapseCommands || expanded)) {
    const commands =
      typeof step.command === "string" ? [step.command] : step.command;
    rows.push("", bold(commands.length === 1 ? "Command" : "Commands"));
    for (const command of commands) rows.push(...commandRows(command, size));
    if (step.extra) rows.push("", ...wrapPlain(step.extra, size));
  }
  return rows;
}

export interface PreviewStep extends SetupAction {
  id: string;
}

function previewFooter(size: number, last: boolean, toggle?: string) {
  const button = (action: string) =>
    inverse(unicodeEnabled ? `  ${action} ↵  ` : `  ${action} (Enter)  `);
  const hints = (detail?: string) =>
    [
      `← → ${dim("browse")}`,
      `Esc ${dim("exit")}`,
      ...(detail ? [`D ${dim(detail)}`] : []),
    ].join("   ");
  // Pick one layout for the whole walkthrough, including steps without commands.
  if (width(hints("commands")) + width(button("Finish")) + 2 <= size)
    return [align(hints(toggle), button(last ? "Finish" : "Next"), size)];
  return [
    `← → browse   Enter ${last ? "finish" : "next"}`,
    ["Esc exit", toggle && `D ${toggle}`].filter(Boolean).join("   "),
  ].flatMap((key) => wrapPlain(key, size));
}

// The meter tracks position in the preview, not completed operations.
export function setupPreviewFrame(
  project: string,
  steps: PreviewStep[],
  index: number,
  expanded: boolean,
  offset: number,
  size: number,
  height: number,
) {
  const step = steps[index];
  if (!step) throw new RangeError("Unknown preview step");
  const section = group(step.id);
  const sections = [...new Set(steps.map((item) => group(item.id)))];
  const commands = expanded && Boolean(step.command);
  const sidebar =
    !commands &&
    size >= 60 &&
    height >= sections.length + 9 &&
    sections.length > 1;
  const rail = sidebar ? 20 : 0;
  const brand = unicodeEnabled ? "▲ " : "";
  const count = `${index + 1} / ${steps.length}`;
  const named = `${brand}${project}  /  Dry run`;
  const showName = width(named) + count.length + 2 <= size;
  const heading = showName
    ? `${bold(brand + project)}${dim("  /  ")}Dry run`
    : bold(`${brand}Dry run`);
  const cells = Math.min(steps.length, 16);
  const fill = Math.ceil((cells * (index + 1)) / steps.length);
  const meter =
    (unicodeEnabled ? "▮" : "=").repeat(fill) +
    dim((unicodeEnabled ? "▯" : "-").repeat(cells - fill));
  const status =
    width(heading) + cells + count.length + 4 <= size
      ? `${meter}  ${count}`
      : count;
  const rule = dim(S.connect.repeat(size));
  const header = [align(heading, status, size)];
  if (height >= 14) header.push(rule, "");
  if (!sidebar && !commands && width(section) <= size && height >= 13)
    header.push(dim(section));
  const footer = previewFooter(
    size,
    index === steps.length - 1,
    step.command ? (commands ? "summary" : "commands") : undefined,
  );
  if (height >= 14) footer.unshift("", rule);
  // Reserve the tallest summary at this width so the footer stays put.
  const pages = commands
    ? []
    : steps.map((item) => {
        const facts = item.facts?.filter(
          ([label, value]) =>
            !showName || label !== "Project" || value !== project,
        );
        return actionSummary({ ...item, facts }, size - rail, true);
      });
  const content =
    pages[index] ??
    setupActionRows(
      { title: step.title, command: step.command, extra: step.extra },
      size,
    );
  // Allow one leading blank line from surface() and one for the cursor.
  const available = Math.max(1, height - 2 - header.length - footer.length);
  const scroll = content.length > available;
  const visible = scroll ? Math.max(1, available - 1) : available;
  const start = Math.min(
    Math.max(0, offset),
    Math.max(0, content.length - visible),
  );
  const body = content.slice(start, start + visible);
  if (scroll && available > 1)
    body.push(dim(`↑↓ ${start + 1}–${start + visible} / ${content.length}`));
  const bodyHeight = Math.min(
    available,
    Math.max(
      sidebar ? sections.length : 0,
      ...pages.map((page) => page.length),
    ),
  );
  while (body.length < bodyHeight) body.push("");
  if (sidebar) {
    // Only show categories present in this project.
    const nav = sections.map((label) =>
      label === section ? bold(`${S.pointer} ${label}`) : dim(`  ${label}`),
    );
    for (let i = 0; i < body.length; i++)
      body[i] = (pad(nav[i] ?? "", rail) + (body[i] ?? "")).trimEnd();
  }
  return { offset: start, lines: [...header, ...body, ...footer] };
}
