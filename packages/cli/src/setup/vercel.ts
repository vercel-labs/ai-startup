// Thin, honest wrappers over the Vercel CLI. Every function reports what
// actually happened — including "the CLI is not installed" and "you are not
// logged in" — instead of collapsing failures into a boolean.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { repositoryRoot } from "./link.ts";
import { type RunResult, readVercel, run, which } from "./process.ts";

export interface ProjectLink {
  projectId: string;
  orgId: string;
  projectName?: string;
}

export function vercelInstalled(): boolean {
  return which("vercel") !== null;
}

export function readProjectLink(cwd: string): ProjectLink | null {
  const path = join(cwd, ".vercel", "project.json");
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<
      string,
      unknown
    >;
    const projectId = parsed.projectId;
    const orgId = parsed.orgId;
    if (
      typeof projectId !== "string" ||
      typeof orgId !== "string" ||
      !/^[\w-]+$/.test(projectId) ||
      !/^[\w-]+$/.test(orgId)
    )
      return null;
    return {
      projectId,
      orgId,
      projectName:
        typeof parsed.projectName === "string" ? parsed.projectName : undefined,
    };
  } catch {
    return null;
  }
}

// A transport error must not send someone with an account through signup.
// null means signed out, undefined means the check was inconclusive.
export async function whoami(cwd: string): Promise<string | null | undefined> {
  const result = await readVercel(cwd, ["whoami"]);
  if (result.code !== 0) {
    const message = result.stdout + result.stderr;
    if (
      result.code === 1 &&
      /logged out|not (?:logged|signed) in|no existing credentials|use .?vercel login/i.test(
        message,
      )
    )
      return null;
    return undefined;
  }
  const name = result.stdout.trim().split("\n").at(-1)?.trim();
  return name || undefined;
}

// Only a verified empty list means the user still needs to finish onboarding.
// The agent or Vercel's project picker resolves the actual team.
export async function vercelTeamStatus(cwd: string) {
  const result = await readVercel(cwd, ["teams", "ls", "--json"]);
  if (result.code !== 0) return "unknown";
  try {
    const data = JSON.parse(result.stdout);
    const teams = Array.isArray(data) ? data : data.teams;
    if (!Array.isArray(teams)) return "unknown";
    if (teams.some((team) => typeof team?.slug === "string" && team.slug))
      return "available";
    return teams.length || data.pagination?.next ? "unknown" : "empty";
  } catch {
    return "unknown";
  }
}

/**
 * Scope flags for a linked project, so a command can never hit the wrong one.
 * Several subcommands (`install`, `connect create`) resolve their team from the
 * CLI's global "current team", not from `.vercel/project.json`, so a project
 * linked into a team the user is not currently switched to gets a resource
 * provisioned in the wrong account and a "Project not found" when it tries to
 * connect it. Passing the linked org explicitly closes that gap.
 */
export function scopeArgs(link: ProjectLink | null): string[] {
  if (!link) return [];
  return ["--scope", link.orgId];
}

export interface EnvEntry {
  key: string;
  target: string[];
}

// An unknown response must never mean "provision a new resource".
// JSON can include readable values. Keep only key names and discard raw output.
export async function listEnv(cwd: string, environment: string) {
  const link = readProjectLink(cwd);
  const result = await readVercel(cwd, [
    "env",
    "ls",
    "--environment",
    environment,
    "--json",
    ...scopeArgs(link),
  ]);
  const keys: string[] = [];
  if (result.code === 0) {
    try {
      const data = JSON.parse(result.stdout);
      const entries = Array.isArray(data)
        ? data
        : (data.envs ?? data.environmentVariables ?? data.variables);
      if (!Array.isArray(entries) || data.pagination?.next) throw new Error();
      for (const row of entries) {
        const key = row?.key ?? row?.name;
        if (typeof key !== "string" || !key) throw new Error();
        if (!row.gitBranch) keys.push(key);
      }
    } catch {
      result.code = 1;
      keys.length = 0;
    }
  }
  return {
    keys: [...new Set(keys)].sort(),
    result: { ...result, stdout: "", stderr: "" },
  };
}

// A connected integration can exist with Development disabled. An absent
// environment variable by itself is insufficient evidence to create one.
export async function integrationStatus(
  cwd: string,
  link: ProjectLink | null,
  slug: string,
) {
  const result = await readVercel(cwd, [
    "integration",
    "list",
    "--integration",
    slug,
    "--json",
    ...scopeArgs(link),
  ]);
  if (result.code !== 0) return "unknown";
  try {
    const data = JSON.parse(result.stdout);
    const resources = Array.isArray(data)
      ? data
      : (data.resources ?? data.stores);
    if (!Array.isArray(resources) || data.pagination?.next) return "unknown";
    return resources.length ? "connected" : "absent";
  } catch {
    return "unknown";
  }
}

// Project resources and team installations are separate. In particular, a
// Neon billing plan can cover other projects on the same team. Filter by
// slug locally: some CLI versions return no installations for --integration
// <slug> even when the unfiltered list contains the installation.
export async function teamInstallation(
  cwd: string,
  link: ProjectLink,
  slug: "neon" | "stripe",
) {
  const result = await readVercel(cwd, [
    "integration",
    "installations",
    "--json",
    ...scopeArgs(link),
  ]);
  if (result.code !== 0) return "unknown";
  try {
    const data = JSON.parse(result.stdout);
    const rows = Array.isArray(data) ? data : data.installations;
    if (!Array.isArray(rows) || data.pagination?.next) return "unknown";
    if (
      rows.some(
        (row) => !row?.slug || (row.teamId && row.teamId !== link.orgId),
      )
    )
      return "unknown";
    const matches = rows.filter((row) => row.slug === slug);
    if (!matches.length) return "absent";
    if (matches.length > 1) return "multiple";
    if (slug === "neon" && matches[0].billingPlan?.name !== "Free")
      return "review-plan";
    return "installed";
  } catch {
    return "unknown";
  }
}

export async function vercelCompatibility(cwd: string) {
  const result = await run("vercel", ["install", "--help"], {
    cwd,
    timeoutMs: 15000,
  });
  return (
    result.code === 0 &&
    (result.stdout + result.stderr).includes("--no-env-pull")
  );
}

export async function projectIssue(
  cwd: string,
  link: ProjectLink,
  checkRoot = true,
) {
  if (
    (process.env.VERCEL_PROJECT_ID &&
      process.env.VERCEL_PROJECT_ID !== link.projectId) ||
    (process.env.VERCEL_ORG_ID && process.env.VERCEL_ORG_ID !== link.orgId)
  )
    return "The shell’s Vercel project or team conflicts with this app. Check VERCEL_PROJECT_ID and VERCEL_ORG_ID.";
  const result = await readVercel(cwd, [
    "api",
    `/v9/projects/${link.projectId}`,
    "--raw",
    ...scopeArgs(link),
  ]);
  const unavailable =
    "Cannot verify the Vercel project and team. Check access and the project link.";
  if (result.code !== 0) return unavailable;
  try {
    const project = JSON.parse(result.stdout);
    if (project.id !== link.projectId || project.accountId !== link.orgId)
      return unavailable;
    if (!checkRoot || !project.link) return;
    const repo = repositoryRoot(cwd);
    if (!repo) return "Cannot verify the Git root of this linked project.";
    const expected = relative(repo, cwd).replaceAll("\\", "/");
    const actual = (project.rootDirectory ?? "")
      .replace(/^\.(?:\/|$)/, "")
      .replace(/\/$/, "");
    if (actual !== expected)
      return `Vercel Root Directory must point to ${expected || "the repository root"} for this app. Check the connected Git repository.`;
    const tracked = await run(
      "git",
      ["ls-files", "--error-unmatch", "package.json"],
      { cwd, timeoutMs: 5000 },
    );
    if (tracked.code !== 0)
      return "The connected Git repository does not track this app’s package.json. Check the repository before deploying.";
  } catch {
    return unavailable;
  }
}

export async function deploymentTarget(
  cwd: string,
  link: ProjectLink,
  host: string,
  verifyHost = false,
): Promise<"production" | "preview" | "unknown" | undefined> {
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) return;
  const response = await readVercel(cwd, [
    "api",
    `/v13/deployments/${host}`,
    "--raw",
    ...scopeArgs(link),
  ]);
  if (response.code !== 0) return;
  try {
    const deployment = JSON.parse(response.stdout);
    if (
      deployment.projectId !== link.projectId ||
      deployment.readyState !== "READY"
    )
      return;
    if (
      verifyHost &&
      deployment.url !== host &&
      !(Array.isArray(deployment.alias) && deployment.alias.includes(host))
    )
      return;
    if (deployment.target === "production") return "production";
    if (
      deployment.target === "preview" ||
      (deployment.target === null && !deployment.customEnvironmentId)
    )
      return "preview";
    return "unknown";
  } catch {
    return;
  }
}

export async function deploymentReady(
  cwd: string,
  link: ProjectLink,
  host: string,
) {
  return Boolean(await deploymentTarget(cwd, link, host));
}

/**
 * `vercel env add` for every branch of one environment. Without `--yes` the
 * CLI asks which Git branch a Preview variable is for, reads end-of-file from
 * the piped value, and exits 0 having added nothing.
 */
export function envAddArgv(
  key: string,
  environment: string,
  sensitive: boolean,
  link: ProjectLink | null,
): string[] {
  return [
    "env",
    "add",
    key,
    "--environment",
    environment,
    ...(sensitive ? ["--sensitive"] : []),
    "--yes",
    ...scopeArgs(link),
  ];
}

/**
 * Adds one variable by piping the value to stdin. The value never appears in
 * argv, in the terminal, or in this process's logs. Exit 0 has been seen with
 * nothing added, so success means the key is listed afterwards.
 */
export async function addEnv(
  cwd: string,
  link: ProjectLink | null,
  key: string,
  value: string,
  environment: string,
  sensitive: boolean,
): Promise<RunResult> {
  const result = await run(
    "vercel",
    envAddArgv(key, environment, sensitive, link),
    {
      cwd,
      stdin: `${value}\n`,
      timeoutMs: 60_000,
    },
  );
  if (result.code !== 0) return result;
  const listed = await listEnv(cwd, environment);
  if (listed.keys.includes(key)) return result;
  return {
    ...result,
    code: 1,
    stderr: `${result.stderr}\n${key} is not listed for ${environment} after \`vercel env add\` exited 0.`,
  };
}

export function pullEnv(
  cwd: string,
  link: ProjectLink | null,
  environment: string,
  destination: string,
  timeoutMs: number,
): Promise<RunResult> {
  return run(
    "vercel",
    [
      "env",
      "pull",
      destination,
      "--environment",
      environment,
      "--yes",
      ...scopeArgs(link),
    ],
    { cwd, timeoutMs },
  );
}

/**
 * The linked project's production hostname. Vercel assigns one when the
 * project is created, so it exists before the first deployment, and it is not
 * always `<name>.vercel.app`: the name may be taken, and some teams use their
 * own default suffix. A null result blocks webhook registration.
 */
export async function productionDomain(
  cwd: string,
  link: ProjectLink,
): Promise<string | null> {
  const result = await run(
    "vercel",
    [
      "api",
      `/v9/projects/${link.projectId}/domains`,
      "--raw",
      ...scopeArgs(link),
    ],
    { cwd, timeoutMs: 60_000 },
  );
  return result.code === 0
    ? parseProductionDomain(result.stdout, link.projectId)
    : null;
}

/**
 * Picks the production hostname out of a project domains listing. Redirects,
 * branch-bound, and custom-environment domains never serve Production, and an
 * unverified one does not resolve yet. A custom domain wins over the platform
 * default because it is the one the app is meant to be reached at.
 */
export function parseProductionDomain(
  stdout: string,
  projectId: string,
): string | null {
  const start = stdout.indexOf("{");
  if (start === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch {
    return null;
  }
  const domains = (parsed as { domains?: unknown } | null)?.domains;
  if (!Array.isArray(domains)) return null;
  const production: string[] = [];
  for (const entry of domains) {
    if (!entry || typeof entry !== "object") continue;
    const domain = entry as Record<string, unknown>;
    if (
      domain.projectId !== projectId ||
      domain.verified !== true ||
      typeof domain.name !== "string" ||
      domain.name.length > 253 ||
      !domain.name.includes(".") ||
      !domain.name
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    )
      continue;
    if (domain.redirect || domain.gitBranch || domain.customEnvironmentId)
      continue;
    production.push(domain.name);
  }
  return (
    production.find((name) => !name.endsWith(".vercel.app")) ??
    production[0] ??
    null
  );
}

export interface Connector {
  /** `<service>/<name>`, the value `connect("...")` and the catalog use. */
  uid: string;
  /** Vercel project IDs the connector is attached to. */
  projectIds: string[];
}

/** Connectors per `connect list` call; the Connect API's own listings use 100. */
const CONNECTOR_PAGE_SIZE = 100;

/**
 * Every connector in the team, with the projects each is attached to, or
 * `connectors: null` when the team could not be listed. "Could not list" is not
 * "none exist": a caller that treated it as empty would re-create connectors
 * that are there.
 *
 * Without `--all-projects` the CLI lists only connectors already attached to
 * the linked project, which for a freshly linked project is nothing, so an
 * existence check built on it re-creates a connector that is there and fails
 * with a 409. `connect create` also does not attach to the linked project on
 * its own, so the attachment list is what decides whether `attach` is needed.
 * The listing is paginated, so every page is read.
 */
export async function listConnectors(
  cwd: string,
  link: ProjectLink | null,
): Promise<{ connectors: Connector[] | null; result: RunResult }> {
  const connectors: Connector[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    const result = await run(
      "vercel",
      [
        "connect",
        "list",
        "--all-projects",
        "--json",
        "--limit",
        String(CONNECTOR_PAGE_SIZE),
        ...(cursor ? ["--next", cursor] : []),
        ...scopeArgs(link),
      ],
      { cwd, timeoutMs: 60_000 },
    );
    const page = result.code === 0 ? parseConnectorPage(result.stdout) : null;
    if (!page) return { connectors: null, result };
    connectors.push(...page.connectors);
    if (!page.next) {
      return {
        connectors: connectors.sort((a, b) => (a.uid < b.uid ? -1 : 1)),
        result,
      };
    }
    // A cursor that comes back twice would page forever.
    if (cursors.has(page.next)) return { connectors: null, result };
    cursors.add(page.next);
    cursor = page.next;
  }
}

/**
 * Reads one page of `connect list --json`, ignoring progress lines. Returns
 * `null` when the output is not a connector listing, which is a "cannot
 * tell", not an empty team.
 */
export function parseConnectorPage(
  stdout: string,
): { connectors: Connector[]; next: string | null } | null {
  const start = stdout.indexOf("{");
  if (start === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("connectors" in parsed) ||
    !Array.isArray(parsed.connectors)
  )
    return null;
  const connectors: Connector[] = [];
  for (const entry of parsed.connectors) {
    if (!entry || typeof entry !== "object" || !("uid" in entry)) continue;
    if (typeof entry.uid !== "string") continue;
    const projectIds: string[] = [];
    if ("projects" in entry && Array.isArray(entry.projects)) {
      for (const project of entry.projects) {
        if (
          project &&
          typeof project === "object" &&
          "id" in project &&
          typeof project.id === "string"
        )
          projectIds.push(project.id);
      }
    }
    connectors.push({ uid: entry.uid, projectIds });
  }
  // `vercel` 69 prints the cursor as `pagination.next` and as `cursor`.
  const pagination = "pagination" in parsed ? parsed.pagination : undefined;
  const next =
    pagination &&
    typeof pagination === "object" &&
    "next" in pagination &&
    typeof pagination.next === "string"
      ? pagination.next
      : "cursor" in parsed && typeof parsed.cursor === "string"
        ? parsed.cursor
        : null;
  return { connectors, next: next || null };
}

/**
 * The `connector` UID `lib/integrations.ts` holds for one integration, or null
 * when the file or the entry is not there as a literal.
 */
export function catalogConnectorUid(source: string, id: string): string | null {
  return connectorField(id).exec(source)?.[3] ?? null;
}

/**
 * Points one integration's `connector` at another UID. Returns null when the
 * entry is not written as a literal, so nothing is edited by guesswork.
 */
export function rewriteCatalogConnector(
  source: string,
  id: string,
  uid: string,
): string | null {
  const field = connectorField(id);
  if (!field.test(source)) return null;
  return source.replace(
    field,
    (_, lead, quote) => `${lead}${quote}${uid}${quote}`,
  );
}

const CATALOG_PATH = "lib/integrations.ts";

export function readCatalogConnectorUid(
  cwd: string,
  id: string,
): string | null {
  const path = join(cwd, CATALOG_PATH);
  if (!existsSync(path)) return null;
  return catalogConnectorUid(readFileSync(path, "utf8"), id);
}

/** Writes the real UID into the app's catalog; false when it could not. */
export function writeCatalogConnectorUid(
  cwd: string,
  id: string,
  uid: string,
): boolean {
  const path = join(cwd, CATALOG_PATH);
  if (!existsSync(path)) return false;
  const next = rewriteCatalogConnector(readFileSync(path, "utf8"), id, uid);
  if (next === null) return false;
  writeFileSync(path, next);
  return true;
}

// The entry's `connector:` literal, without running past the entry's own
// closing brace into the next service.
function connectorField(id: string): RegExp {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^\\s*["']?${escaped}["']?:\\s*\\{(?:(?!\\n\\s*\\},?\\n)[\\s\\S])*?\\bconnector:\\s*)(["'\`])([^"'\`]+)\\2`,
    "m",
  );
}

/** The argv for attaching a connector to the linked project, shown before it runs. */
export function attachArgv(uid: string, link: ProjectLink): string[] {
  return [
    "connect",
    "attach",
    uid,
    "--project",
    link.projectId,
    "--yes",
    ...scopeArgs(link),
  ];
}

/** Pulls a connector UID out of `vercel connect create` output. */
export function parseConnectorUid(
  output: string,
  service: string,
): string | null {
  const pattern = new RegExp(`(${service}/[A-Za-z0-9._-]+)`);
  const match = pattern.exec(output);
  return match?.[1] ?? null;
}

/** `.env.example` is authored and meant to ship; every other `.env` is local state. */
function isLocalEnvFile(path: string): boolean {
  const name = path.replaceAll("\\", "/").split("/").at(-1) ?? path;
  return name.startsWith(".env") && name !== ".env.example";
}

/**
 * Reads the local environment files out of a `vercel deploy --dry --json`
 * inventory. The inventory reports both `files` (what would be uploaded) and
 * `ignored` (what `.vercelignore` excluded), so it has to be parsed rather than
 * searched: a substring match finds `.env.local` in `ignored` and so refuses to
 * deploy precisely the projects whose exclusions work.
 *
 * Returns `null` when the output is not an inventory, which is a "cannot tell",
 * not a "nothing leaked".
 */
export function uploadedEnvFiles(stdout: string): string[] | null {
  const start = stdout.indexOf("{");
  if (start < 0) return null;
  let inventory: unknown;
  try {
    inventory = JSON.parse(stdout.slice(start));
  } catch {
    return null;
  }
  const files = (inventory as { files?: unknown } | null)?.files;
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.some((file) => typeof file?.path !== "string" || !file.path)
  )
    return null;
  return files
    .map((entry) => (entry as { path?: unknown })?.path)
    .filter((path): path is string => typeof path === "string")
    .filter(isLocalEnvFile);
}

export function deploymentUrl(output: string): string | null {
  const match = /https:\/\/[A-Za-z0-9.-]+\.[A-Za-z0-9.-]+/.exec(output);
  return match?.[0] ?? null;
}
