// The wizard draws inside the shell's normal scrollback. Use the terminal's
// foreground and background so the same controls work on light and dark themes.
import { bold, S, unicodeEnabled, width, wrapText } from "./ansi.ts";

const stages = ["Mode", "Project", "Integrations", "Review"] as const;
export type CreateStage = (typeof stages)[number];

export function panelWidth(columns: number) {
  return Math.max(20, Math.min(columns || 80, 76));
}

/** Wrap before styling so long paths and IDs can split without cutting ANSI codes. */
export function wrapPlain(text: string, size: number): string[] {
  return wrapText(text, size).flatMap((line) => {
    const parts = [];
    for (let i = 0; i < line.length; i += size)
      parts.push(line.slice(i, i + size));
    return parts.length ? parts : [""];
  });
}

export function pad(text: string, size: number) {
  return text + " ".repeat(Math.max(0, size - width(text)));
}

export const inset = 6;

export function align(left: string, right: string, size: number) {
  return pad(left, size - width(right)) + right;
}

export type Row = readonly [label: string, description: string];

/** Leave room for a readable description or stack it under its label. */
export function formatRows(rows: readonly Row[], size: number): string[] {
  const column = Math.max(0, ...rows.map(([label]) => width(label))) + 4;
  const stacked = size - column < 24;
  const indent = " ".repeat(stacked ? 4 : column);
  return rows.flatMap(([label, description]) => {
    const name = `  ${bold(label)}`;
    if (!description) return [name];
    const parts = wrapText(description, size - indent.length);
    if (stacked) return [name, ...parts.map((part) => indent + part)];
    return parts.map(
      (part, index) => (index ? indent : pad(name, column)) + part,
    );
  });
}

export function masthead(
  size: number,
  stage?: CreateStage,
  flow: readonly CreateStage[] = stages,
) {
  const brand = bold(unicodeEnabled ? "▲ ai-startup" : "ai-startup");
  if (!stage) return brand;
  const index = flow.indexOf(stage);
  const count = `${index + 1}/${flow.length}`;
  const segments = flow
    .map((_, i) =>
      i <= index ? (unicodeEnabled ? "━━━" : "===") : S.connect.repeat(3),
    )
    .join(" ");
  const section = `${brand}  /  ${stage}`;
  const compact = `${brand} / ${stage}`;
  const full = `${segments}   ${count}`;
  const meter = width(section) + width(full) + 2 <= size ? full : count;
  return align(
    width(section) + width(meter) + 2 <= size
      ? section
      : width(compact) + width(meter) + 2 <= size
        ? compact
        : stage,
    meter,
    size,
  );
}

// Inherit the terminal background, including any transparency.
export function surface(lines: string[]) {
  return ["", ...lines.map((line) => (line ? `   ${line}` : ""))].join("\n");
}

export interface ProjectReview {
  flow?: readonly CreateStage[];
  mode?: "internal" | "subscription";
  install?: boolean;
  git?: boolean;
  name: string;
  directory: string;
  manager: string;
  files: number;
  features: string[];
  integrations: string[];
  eve?: string[];
  connector: string;
}

export function reviewRows(
  plan: ProjectReview,
  size: number,
  view: "summary" | "details" | "preview",
) {
  const rows = [
    masthead(size, "Review", plan.flow),
    S.connect.repeat(size),
    "",
  ];
  if (view !== "details") {
    rows.push(
      ...wrapPlain(plan.name, size).map(bold),
      ...(plan.mode
        ? wrapPlain(
            plan.mode === "internal"
              ? "Internal workspace · Invite only"
              : "Subscription product · Stripe",
            size,
          )
        : []),
      ...wrapPlain(`${plan.directory}  ·  ${plan.manager}`, size),
      "",
    );
    const metrics = [
      [String(plan.files), "Files"],
      [String(plan.features.length), "Features"],
      [String(plan.integrations.length), "Integrations"],
    ] as const;
    if (size >= 36) {
      const gap = Math.min(20, Math.floor(size / 3));
      rows.push(
        metrics
          .map(([count]) => pad(bold(count), gap))
          .join("")
          .trimEnd(),
        metrics
          .map(([, label]) => pad(label, gap))
          .join("")
          .trimEnd(),
      );
    } else {
      for (const [count, label] of metrics)
        rows.push(`${pad(bold(count), 4)}${label}`);
    }
  }
  if (view === "summary" && (plan.install || plan.git)) {
    rows.push(
      "",
      ...wrapPlain(
        [
          plan.install ? "Install dependencies" : "",
          plan.git ? "Initialize Git if needed" : "",
        ]
          .filter(Boolean)
          .join(" · "),
        size,
      ),
    );
  }
  if (plan.eve?.length)
    rows.push(
      "",
      ...wrapPlain(`Eve (agent-wide)  ${plan.eve.join(", ")}`, size),
    );
  if (view !== "summary") {
    const services = plan.integrations;
    if (view === "preview") rows.push("");
    rows.push(
      ...wrapPlain(
        plan.mode === "internal"
          ? "Includes Neon, private chats, personal schedules and team skills."
          : "Includes a marketing site, Neon, auth, dashboard and Eve assistant.",
        size,
      ),
    );
    const list = (items: string[], space: number) =>
      items.flatMap((item) =>
        wrapPlain(item, space - 2).map(
          (part, i) => `${i ? " " : S.connect} ${part}`,
        ),
      );
    if (size >= 58 && services.length && plan.features.length) {
      const left = list(plan.features, 30);
      const right = list(services, size - 32);
      rows.push("", pad(bold("Features"), 32) + bold("Integrations"));
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        rows.push(pad(left[i] ?? "", 32) + (right[i] ?? ""));
      }
    } else {
      if (plan.features.length)
        rows.push("", bold("Features"), ...list(plan.features, size));
      if (services.length)
        rows.push("", bold("Integrations"), ...list(services, size));
    }
    if (services.length)
      rows.push("", ...wrapPlain(`Connector name  ${plan.connector}`, size));
  }
  return rows;
}
