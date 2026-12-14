// The catalog the integrations page renders: every third-party account a user
// can let the agent work in, connected or not. It is also the single source the
// agent reads: `agent/connections/integrations.ts` resolves this catalog each
// turn and registers only the services the signed-in user has connected, so
// the model never sees, searches, or is asked to sign in to anything else.
//
// Adding an integration is one entry here. `url` is the MCP server the agent
// speaks to; `connector` is the Vercel Connect connector UID, not a secret.
// Create it from this directory so Connect attaches it to the project, then
// copy the UID the CLI prints; it is not always `<host>/<name>`:
//   vercel connect create notion --connection-method mcp --name ai-startup
//   vercel connect create google --connection-method oauth --name ai-startup --data @google-oauth.json
//   vercel connect create stripe --connection-method mcp --name reference-app
export const integrations = {
  vercel: {
    name: "Vercel",
    description:
      "Manage projects and deployments, inspect build logs and configuration, and search Vercel documentation.",
    url: "https://mcp.vercel.com",
    connector: "vercel/ai-startup",
  },
  notion: {
    name: "Notion",
    description:
      "Search and read workspace pages and databases, then create or update pages, databases, and comments.",
    url: "https://mcp.notion.com/mcp",
    connector: "notion/ai-startup",
  },
  github: {
    name: "GitHub",
    description:
      "Search repositories and code, manage issues and pull requests, inspect Actions runs, and review notifications.",
    // The unscoped MCP endpoint, so the grant carries every toolset. The
    // `/mcp/readonly` and `/mcp/x/<toolset>` variants trade tools for a much
    // smaller schema payload, which is the lever to pull if cost bites.
    url: "https://api.githubcopilot.com/mcp/",
    connector: "github/ai-startup",
  },
  google: {
    name: "Google",
    description:
      "Search and read Gmail messages, threads, drafts, and labels, and create draft emails.",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    connector: "google/ai-startup",
  },
  stripe: {
    name: "Stripe",
    description:
      "Manage customers, payments, invoices, subscriptions, products, and other Stripe billing data.",
    url: "https://mcp.stripe.com",
    connector: "stripe/reference-app",
  },
} as const;

export type IntegrationId = keyof typeof integrations;

export const integrationIds = Object.keys(integrations) as IntegrationId[];

// Narrow an id that arrived from a form submission before it selects a
// connector. `hasOwn` keeps inherited keys such as `__proto__` out.
export function isIntegrationId(value: unknown): value is IntegrationId {
  return typeof value === "string" && Object.hasOwn(integrations, value);
}
