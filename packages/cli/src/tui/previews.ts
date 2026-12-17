import { paidTiers } from "../catalog/billing.ts";
import { bold, S, unicodeEnabled, width } from "./ansi.ts";
import { align, pad, wrapPlain } from "./layout.ts";

// Product details stay visible even when there's no room for the example.
export interface Preview {
  description: string;
  title: string;
  tag?: string;
  rows: (columns: number) => string[];
}

function trend(label: string, samples: string, value: string, columns: number) {
  const chart = unicodeEnabled ? samples : "";
  return align(pad(label, 10) + chart, value, columns);
}

export const featurePreviews: Record<string, Preview> = {
  "speed-insights": {
    description:
      "Measure load time, responsiveness and layout shifts for real users.",
    title: "Core Web Vitals",
    tag: "Sample",
    rows: (size) => [
      trend("LCP", "▂▃▃▅▄▂▃▃▆▄▃▂▂▃", "1.8 s", size),
      trend("INP", "▃▂▃▂▁▂▅▃▆▃▂▃▂▂", "96 ms", size),
      trend("CLS", "▁▁▃▁▂▁▁▁▄▂▁▁▁▁", "0.04", size),
    ],
  },
  analytics: {
    description: "Enable Web Analytics on Vercel to track views for each page.",
    title: "Page views",
    tag: "Sample",
    rows: (size) => [
      trend("/", "▁▂▂▃▅▂▅▃▄▅▃▆▅▇", "2,480", size),
      trend("/blog", "▁▁▂▁▁▅▃▃▂▃▅▄▃▅", "862", size),
      trend("/sign-in", "▂▁▁▂▃▁▃▂▂▁▂▂▁▃", "316", size),
    ],
  },
  blog: {
    description:
      "Write posts in Markdown. Each file in _posts/ becomes a static page under /blog.",
    title: "Blog routes",
    rows: (size) => [
      align("/blog", "Index", size),
      align("/blog/hello-world", "Post", size),
      align("/blog/writing-a-post", "Post", size),
    ],
  },
  "bot-protection": {
    description:
      "BotID blocks automated email sign-ins and sign-ups before they reach your auth handler.",
    title: "Protected routes",
    rows: () => [
      "POST  /api/auth/sign-in/email",
      "POST  /api/auth/sign-up/email",
    ],
  },
  billing: {
    description:
      "Users must pick a plan to open the dashboard. Plans set monthly AI token limits.",
    title: "Stripe plans",
    tag: "Monthly",
    rows: (size) => [
      align("Free", "$0", size),
      ...paidTiers.map((tier) =>
        align(tier.name, `$${(tier.unitAmount / 100).toFixed(2)}`, size),
      ),
    ],
  },
  deploy: {
    description:
      "Walk through deployment during setup. A new project’s first deploy goes to production.",
    title: "Vercel deployments",
    rows: (size) => [
      align("First deploy", "Production", size),
      align("Later runs", "Preview", size),
    ],
  },
};

function assistant(description: string, request: string): Preview {
  return {
    description,
    title: "Example request",
    rows: (size) => wrapPlain(`“${request}”`, size),
  };
}

export const integrationPreviews: Record<string, Preview> = {
  vercel: assistant(
    "Manage projects and deployments, read build logs and search Vercel docs.",
    "Why did my last deployment fail?",
  ),
  notion: assistant(
    "Find pages and databases in your workspace, update them and add comments.",
    "Summarize the decisions from our latest planning notes.",
  ),
  github: assistant(
    "Search code, manage issues and pull requests, and check CI runs.",
    "Which open pull requests have failing checks?",
  ),
  google: assistant(
    "Read Gmail and draft replies. Google requires your own OAuth client.",
    "Draft a reply to the latest customer feedback.",
  ),
};

// Keep the example and footer in the same place as the user moves through
// the list. Short windows always get the full description first.
const previewHeight = 9;
export function renderPreview(
  preview: Preview,
  columns: number,
  available: number,
) {
  const lines = wrapPlain(preview.description, columns);
  if (available < previewHeight || lines.length > 3) return lines;
  const header = align(bold(preview.title), preview.tag ?? "", columns);
  const rows = preview.rows(columns);
  if (rows.length > 3 || rows.some((row) => width(row) > columns)) return lines;
  while (lines.length < 4) lines.push("");
  lines.push(header, S.connect.repeat(columns), ...rows);
  while (lines.length < previewHeight) lines.push("");
  return lines;
}
