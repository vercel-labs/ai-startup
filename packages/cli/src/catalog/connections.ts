// Every third-party account the generated assistant can act in. Selecting one
// adds it to `lib/integrations.ts` and adds a `vercel connect create` step to
// the guided setup.
//
// `method` matters: passing an MCP URL to `vercel connect create` routes to
// automatic registration against Vercel's own OAuth app, which most teams are
// not entitled to. Naming the curated connector and choosing the method
// explicitly is the path that works.

import { type Connection, defineConnection } from "@ai-startup/feature-kit";

const list: Connection[] = [
  defineConnection({
    id: "vercel",
    name: "Vercel",
    description:
      "Manage projects and deployments, inspect build logs and configuration, and search Vercel documentation.",
    mcpUrl: "https://mcp.vercel.com",
    method: "mcp",
    notes:
      "Use the curated `vercel` connector. Passing https://mcp.vercel.com as the connector fails unless the team has automatic registration.",
  }),
  defineConnection({
    id: "notion",
    name: "Notion",
    description:
      "Search and read workspace pages and databases, then create or update pages, databases, and comments.",
    mcpUrl: "https://mcp.notion.com/mcp",
    method: "mcp",
  }),
  defineConnection({
    id: "github",
    name: "GitHub",
    description:
      "Search repositories and code, manage issues and pull requests, inspect Actions runs, and review notifications.",
    mcpUrl: "https://api.githubcopilot.com/mcp/",
    urlNote: `The unscoped MCP endpoint, so the grant carries every toolset. The
\`/mcp/readonly\` and \`/mcp/x/<toolset>\` variants trade tools for a much
smaller schema payload, which is the lever to pull if cost bites.`,
    method: "none",
    notes:
      "GitHub's MCP server cannot be registered as its own connector: that path needs dynamic client registration, which GitHub does not support. The curated `github` connector issues the token its MCP server accepts, and publishes no connection methods of its own.",
  }),
  defineConnection({
    id: "google",
    name: "Google",
    description:
      "Search and read Gmail messages, threads, drafts, and labels, and create draft emails.",
    mcpUrl: "https://gmailmcp.googleapis.com/mcp/v1",
    method: "oauth",
    byoOAuth: true,
    oauthDocsUrl: "https://console.cloud.google.com/apis/credentials",
  }),
  defineConnection({
    id: "stripe",
    name: "Stripe",
    description:
      "Manage customers, payments, invoices, subscriptions, products, and other Stripe billing data.",
    mcpUrl: "https://mcp.stripe.com",
    method: "mcp",
  }),
];

// Every customer-managed OAuth client has to allow this redirect URL, or the
// provider rejects Connect's authorization request.
export const CONNECT_REDIRECT_URI = "https://connect.vercel.com/callback";

export const connections: Record<string, Connection> = Object.fromEntries(
  list.map((connection) => [connection.id, connection]),
);

/**
 * The `vercel connect create` arguments for one connector.
 *
 * Shared so the walkthrough that runs the command and the SETUP.md that
 * records it cannot disagree about what it takes.
 */
export function connectorArgv(
  connection: Connection,
  connectName: string,
  supplied: { dataFile?: string } = {},
): string[] {
  const argv = ["connect", "create", connection.id];
  // A curated connector that publishes no methods rejects the flag outright
  // rather than ignoring it, which is what `"none"` records.
  if (connection.method !== "none") {
    argv.push("--connection-method", connection.method);
  }
  argv.push("--name", connectName);
  if (supplied.dataFile) argv.push("--data", `@${supplied.dataFile}`);
  return argv;
}

/** Stable presentation order for the selector. */
export const connectionIds: string[] = list.map((connection) => connection.id);

/**
 * Pre-selected in the TUI and taken as-is by `--yes` and runs without a
 * terminal, so both get the same app.
 */
export const defaultConnectionIds: string[] = ["vercel", "notion", "github"];
