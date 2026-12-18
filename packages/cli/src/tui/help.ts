import { ArgError, type COMMANDS, type ParsedArgs } from "../args.ts";
import { defaultConnectionIds } from "../catalog/connections.ts";
import { PACKAGE_MANAGERS } from "../engine/plan.ts";
import { bold, wrapText } from "./ansi.ts";
import { formatRows, masthead, type Row } from "./layout.ts";

interface HelpPage {
  usage: string;
  description: string;
  commands?: Row[];
  options: Row[];
  examples: Row[];
}

const globalOptions: Row[] = [
  ["-h, --help", "Show help for the current command"],
  ["--verbose", "Show generation progress, setup commands, SQL and timings"],
  ["-v, --version", "Print the installed version"],
];

const selections: Row[] = [
  ["--all-features", "Include every optional feature"],
  ["--all-integrations", "Include every built-in integration"],
];
const preview: Row[] = [
  ["--dry-run", "Preview changes without writing files"],
  ["--json", "Print the plan as JSON without applying changes"],
];
const install: Row[] = [
  ["--install", "Install dependencies"],
  ["--no-install", "Skip installation. Incompatible with Eve items"],
];

type Topic = (typeof COMMANDS)[number];
const pages: Record<Topic, HelpPage> = {
  create: {
    usage: "create [directory] [options]",
    description:
      "Create a Next.js app. Omit create to use the directory as the first argument.",
    options: [
      ...selections,
      ["--mode <MODE>", "Choose internal or subscription"],
      ["--connect-name <NAME>", "Use <service>/<name> for Vercel Connect IDs"],
      ["--dir <DIR>", "Set the destination instead of passing a directory"],
      ...preview,
      [
        "--summary",
        "With --json, omit file contents and list counts, skills and approvals",
      ],
      [
        "--eve <IDS>",
        "Install connections, channels or extensions from the Eve registry",
      ],
      [
        "--features <IDS>",
        "Set feature IDs with commas. Use none for the core app",
      ],
      [
        "--git, --no-git",
        "Initialize local Git or skip Git and the GitHub prompt",
      ],
      ...install,
      [
        "--integrations <IDS>",
        `Defaults to ${defaultConnectionIds.join(", ")}`,
      ],
      ["--no-integrations", "Skip all per-user integrations"],
      [
        "-n, --name <NAME>",
        "Set the package name. Defaults to the directory name",
      ],
      [
        "--package-manager <PM>",
        `Choose ${PACKAGE_MANAGERS.join(", ")}. Prefers installed pnpm`,
      ],
      ["--setup, --no-setup", "Run or skip guided Vercel setup after creation"],
      ["--title <TITLE>", "Set the display name in the app"],
      ["-y, --yes", "Accept defaults without prompting"],
    ],
    examples: [
      ["Start the wizard", "my-startup"],
      ["Preview an invite-only workspace", "acme --mode internal --json"],
      [
        "Preview an app with a blog and GitHub",
        "my-startup --features blog --integrations github --dry-run",
      ],
      [
        "Generate an app without optional features or integrations",
        "create my-startup --features none --no-integrations --yes",
      ],
    ],
  },
  add: {
    usage: "add [items...] [options]",
    description: "Run in a generated app. Omit items to open the add menu.",
    commands: [
      ["page <paths...>", "Add public pages or signed-in dashboard pages"],
      ["pages", "Open the page wizard"],
      ["features", "Choose optional features"],
      ["connections", "Choose integrations or browse the Eve registry"],
    ],
    options: [
      ...selections,
      ["--dir <DIR>", "Use a generated app in another directory"],
      ...preview,
      [
        "--eve <IDS>",
        "Install connections, channels or extensions from the Eve registry",
      ],
      ["--features <IDS>", "Add features by ID, separated by commas"],
      ...install,
      ["--integrations <IDS>", "Let users connect their own service accounts"],
      ["--pages <PATHS>", "Add paths such as about,dashboard/reports"],
      ["-y, --yes", "Apply changes and skip interactive Eve setup"],
    ],
    examples: [
      ["Open the add menu", "add"],
      ["Add a Slack channel", "add channel/slack"],
      [
        "Add a public page and a signed-in page",
        "add page about dashboard/reports",
      ],
      ["Preview a blog and a GitHub integration", "add blog github --dry-run"],
      [
        "Preview an Eve connection for a coding agent",
        "add connection/linear --json",
      ],
    ],
  },
  setup: {
    usage: "setup [directory] [options]",
    description: "Set up Vercel services or resume setup for an existing app.",
    options: [
      ["--dry-run", "Show the steps without running them"],
      [
        "--agent",
        "Run linked setup as JSON, pausing for browser actions and approval",
      ],
      [
        "--open",
        "With --agent, open the next Marketplace page in the desktop browser",
      ],
      [
        "--wait",
        "With --agent, check one Marketplace connection for up to five minutes",
      ],
      [
        "--allow-deploy",
        "With --agent, authorize deployment including a possible first Production release",
      ],
      [
        "--allow-live-stripe",
        "With --agent, authorize live Stripe product and webhook changes",
      ],
      [
        "--oauth-file <PATH>",
        "With --agent, use a private Google OAuth JSON file outside the app",
      ],
      ["--json", "Print step outcomes as JSON. Use --dry-run to preview only"],
      ["-y, --yes", "Run steps without prompting. Services may incur charges"],
    ],
    examples: [
      ["Review the setup steps", "setup --dry-run"],
      ["Resume guided setup in another directory", "setup ./my-startup"],
    ],
  },
  owner: {
    usage: "owner [directory] --email <address> --origin <url>",
    description:
      "Open a private owner sign-up in your local browser using this workspace’s configured database.",
    options: [
      ["--email <address>", "First owner’s email"],
      [
        "--origin <url>",
        "Local development origin or verified linked deployment using the same database",
      ],
      ["--json", "Report the handoff without including an invitation"],
    ],
    examples: [
      [
        "Open local sign-up",
        "owner --email owner@example.com --origin http://localhost:3000",
      ],
    ],
  },
  doctor: {
    usage: "doctor [directory] [options]",
    description: "Check the project, local tools and connected services.",
    options: [
      ["--fix", "Review and confirm each repair in an interactive terminal"],
      ["--json", "Print the diagnostic report as JSON"],
    ],
    examples: [
      ["Check the current project", "doctor"],
      ["Review available repairs", "doctor --fix"],
    ],
  },
  list: {
    usage: "list [options]",
    description:
      "List the features and integrations available to create and add.",
    options: [
      ["--json", "Print the catalog as JSON"],
      [
        "--registry",
        "Fetch all Eve connections, channels and extensions online",
      ],
    ],
    examples: [
      ["Show built-in options and defaults", "list"],
      ["Find Eve item IDs to pass to add", "list --registry"],
    ],
  },
  help: {
    usage: "help [command]",
    description: "Show available commands or get help for one command.",
    options: [],
    examples: [["Show options for add", "help add"]],
  },
  version: {
    usage: "version",
    description: "Print the installed version.",
    options: [],
    examples: [["Check the installed version", "--version"]],
  },
};

const addTopics: Record<string, HelpPage> = {
  page: {
    usage: "add page <paths...> [options]",
    description:
      "Use a slug for a public page or dashboard/<slug> to require sign-in.",
    options: [
      ["--dir <DIR>", "Use a generated app in another directory"],
      ...preview,
      ["-y, --yes", "Create the pages without prompting"],
    ],
    examples: [
      ["Add a page to the site header", "add page about"],
      [
        "Preview a page in the dashboard sidebar",
        "add page dashboard/reports --dry-run",
      ],
    ],
  },
  pages: {
    usage: "add pages",
    description:
      "Choose a public or signed-in page in an interactive terminal.",
    options: [],
    examples: [
      ["Open the page wizard", "add pages"],
      ["Specify a path directly", "add page about"],
    ],
  },
  features: {
    usage: "add features",
    description:
      "Choose features in an interactive terminal. Press Space to toggle a feature.",
    options: [],
    examples: [
      ["Open the feature picker", "add features"],
      ["Preview features by ID", "add --features blog,analytics --dry-run"],
    ],
  },
  connections: {
    usage: "add connections",
    description:
      "Choose per-user integrations. Select View more… to search the Eve registry.",
    options: [],
    examples: [
      ["Open the connection picker", "add connections"],
      ["Let users connect GitHub", "add --integrations github"],
      ["Browse Eve item IDs", "list --registry"],
      ["Preview an agent-wide connection", "add connection/linear --dry-run"],
    ],
  },
};

const overview: HelpPage = {
  usage: "[command | directory] [options]",
  description:
    "Create an app or extend one. Run inside a generated project to open its menu.",
  commands: [
    ["create", "Create a new app (default)"],
    ["add", "Add pages, features, connections, channels or extensions"],
    ["list", "Browse built-in options and the Eve registry"],
    ["setup", "Configure Vercel services or resume setup"],
    ["doctor", "Check the project and review repairs"],
    ["owner", "Open private workspace owner sign-up"],
    ["help", "Show help for a command"],
  ],
  options: globalOptions,
  examples: [
    ["Create an app", "my-startup"],
    ["Open the add menu from the project directory", "add"],
    ["Preview a new page without writing files", "add page about --dry-run"],
    ["Show options for a command", "add --help"],
  ],
};

export function renderHelp(
  args: ParsedArgs,
  columns = process.stdout.columns || 80,
) {
  const size = Math.max(32, Math.min(columns, 100));
  const target = args.command === "help" ? args.positional[0] : args.command;
  if (target && !Object.hasOwn(pages, target))
    throw new ArgError(`Unknown command "${target}".`);
  const item = args.positional[args.command === "help" ? 1 : 0];
  const nested =
    target === "add" && item && Object.hasOwn(addTopics, item)
      ? addTopics[item]
      : undefined;
  if (args.command === "help" && item && !nested)
    throw new ArgError(`Unknown help topic "${target} ${item}".`, target);
  const page = nested ?? (target ? pages[target as Topic] : overview);
  const lines = [
    ...wrapText(`${masthead(size)} ${bold(page.usage)}`, size),
    ...wrapText(page.description, size),
  ];
  function section(label: string, rows: Row[]) {
    if (rows.length) lines.push("", bold(label), ...formatRows(rows, size));
  }
  if (page.commands) section("Commands:", page.commands);
  section(target ? "Options:" : "Global Options:", page.options);
  if (nested)
    lines.push(
      "",
      ...wrapText("See ai-startup add --help for all add options.", size),
    );
  if (target)
    lines.push(
      "",
      ...wrapText(`${bold("Global Options:")} See \`ai-startup --help\``, size),
    );
  lines.push("", bold("Examples:"));
  for (const [i, [title, command]] of page.examples.entries()) {
    if (i) lines.push("");
    lines.push(...wrapText(title, size - 2).map((line) => `  ${line}`));
    // A pasted example must stay a single shell command, even on a narrow screen.
    lines.push(`    ${bold(`npx ai-startup ${command}`)}`);
  }
  return `${lines.join("\n")}\n`;
}
