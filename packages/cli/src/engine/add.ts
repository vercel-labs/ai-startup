import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ImportSpec, ResolveError } from "@ai-startup/feature-kit";
import {
  catalogConnectorUid,
  rewriteCatalogConnector,
} from "../setup/vercel.ts";
import { readProjectState } from "../setup/walkthrough.ts";
import { readAnchorBodies, readBaseManifest } from "./base.ts";
import { loadCatalog } from "./catalog.ts";
import { Changes, projectPath } from "./changes.ts";
import { renderEnvExample, renderSetupDoc, substitute } from "./execute.ts";
import { applyRegion, findRegions } from "./inject.ts";
import {
  LEGACY_PNPM_WORKSPACE,
  type PackageManager,
  type Plan,
  PNPM_WORKSPACE,
  plan,
} from "./plan.ts";
import { resolve } from "./resolve.ts";

type Manifest = Partial<
  Pick<
    Plan["packageJson"],
    "scripts" | "dependencies" | "devDependencies" | "overrides"
  >
>;

export interface Additions {
  features: string[];
  connections: string[];
  pages: string[];
  eve: string[];
}

export const stateFile = ".ai-startup.json";
export const unique = (ids: string[]) => [...new Set(ids)].sort();

export function openProject(root: string) {
  const changes = new Changes(root);
  projectPath(root, stateFile);
  const state = readProjectState(root);
  if (!state)
    throw new ResolveError(
      "Run add in a generated app with a valid .ai-startup.json, or pass --dir <path>.",
    );
  const metadata = JSON.parse(changes.read(stateFile));
  if (
    metadata.generator !== "ai-startup" ||
    metadata.version !== 1 ||
    typeof state.connectName !== "string" ||
    !/^[A-Za-z0-9._-]+$/.test(state.connectName) ||
    ![
      metadata.pages ?? [],
      metadata.eve ?? [],
      metadata.pendingEve ?? [],
      metadata.features,
      metadata.connections,
    ].every(
      (list) =>
        Array.isArray(list) && list.every((id) => typeof id === "string"),
    )
  )
    throw new ResolveError("Unsupported project metadata in .ai-startup.json.");
  const raw = changes.read("package.json");
  let manifest: Manifest;
  try {
    manifest = JSON.parse(raw);
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
      throw new Error();
  } catch {
    throw new ResolveError(
      "Fix the invalid package.json before adding to this app.",
    );
  }
  const selected: Additions = {
    ...state,
    pages: metadata.pages ?? [],
    eve: metadata.eve ?? [],
  };
  return { changes, state, metadata, manifest, selected };
}

function newImports(previous: string[], next: string[]): ImportSpec[] {
  const old: ImportSpec[] = previous.map((raw) => JSON.parse(raw));
  return next.flatMap((raw) => {
    if (previous.includes(raw)) return [];
    const spec: ImportSpec = JSON.parse(raw);
    const prior = old.find(
      (item) => item.from === spec.from && item.typeOnly === spec.typeOnly,
    );
    if (!prior) return [spec];
    const named = spec.named?.filter((name) => !prior.named?.includes(name));
    return named?.length ? [{ ...spec, named, default: undefined }] : [];
  });
}

function mergePackage(manifest: Manifest, before: Plan, after: Plan) {
  let changed = false;
  for (const field of [
    "dependencies",
    "devDependencies",
    "scripts",
    "overrides",
  ] as const) {
    for (const [key, value] of Object.entries(after.packageJson[field])) {
      if (Object.hasOwn(before.packageJson[field], key)) continue;
      manifest[field] ??= {};
      const section: Record<string, unknown> = manifest[field];
      if (typeof section !== "object" || Array.isArray(section))
        throw new ResolveError(`Invalid package.json field ${field}.`);
      if (Object.hasOwn(section, key)) {
        // Eve channels may already have installed the Connect SDK for the agent.
        if (
          field === "dependencies" &&
          key === "@vercel/connect" &&
          /^\^?3\.\d+\.\d+$/.test(String(section[key]))
        )
          continue;
        if (JSON.stringify(section[key]) !== JSON.stringify(value))
          throw new ResolveError(
            `package.json already defines ${field}.${key} differently. Resolve the conflict first.`,
          );
        continue;
      }
      section[key] = value;
      changed = true;
    }
  }
  return changed;
}

// A deleted navigation component may still be imported by the stock layout.
// Only remove the generated import and JSX from an exact template match.
function detachMissingNavigation(
  changes: Changes,
  baseRoot: string,
  before: Plan,
  sidebar: boolean,
  warnings: string[],
) {
  const layout = sidebar
    ? "app/dashboard/layout.tsx"
    : "app/(marketing)/layout.tsx";
  const module = sidebar ? "components/app-sidebar" : "components/nav";
  const current = changes.read(layout, "");
  if (!current.includes(`@/${module}`)) return;
  // A replacement module can still satisfy the extensionless import.
  if (
    ["", ".ts", ".js", ".jsx", ".mjs"].some((ext) =>
      existsSync(projectPath(changes.root, module + ext)),
    )
  )
    return;

  const source = current.replaceAll("\r\n", "\n");
  const template = substitute(
    readFileSync(join(baseRoot, layout), "utf8"),
    before,
    layout,
  );
  if (source !== template) {
    warnings.push(
      `Check the import of @/${module} in ${layout}. The customized layout was left unchanged.`,
    );
    return;
  }
  const updated = sidebar
    ? source
        .replace('import { AppSidebar } from "@/components/app-sidebar";\n', "")
        .replace(/^ +<AppSidebar\n.*?^ +\/>\n/ms, "")
    : source
        .replace('import { Nav } from "@/components/nav";\n', "")
        .replace("      <Nav />\n", "");
  changes.update(
    layout,
    current.includes("\r\n") ? updated.replaceAll("\n", "\r\n") : updated,
  );
  warnings.push(`Removed the missing @/${module} reference from ${layout}.`);
}

export function planAdd(
  project: ReturnType<typeof openProject>,
  request: Additions,
) {
  const { state, metadata, selected, manifest, changes } = project;
  if (request.features.includes("internal"))
    throw new ResolveError("Use --mode internal when creating a new project.");
  if (
    selected.features.includes("internal") &&
    (request.features.some((id) => ["billing", "blog"].includes(id)) ||
      request.pages.some((path) => !path.startsWith("dashboard/")))
  )
    throw new ResolveError(
      "Internal workspaces allow dashboard pages only and exclude billing and blog.",
    );
  const { root, projectName, connectName } = state;
  const catalog = loadCatalog();
  // Keep the retired example route in older projects when composing sidebar links.
  if (selected.features.includes("dashboard-example")) {
    catalog.features = [
      ...catalog.features,
      {
        id: "dashboard-example",
        label: "Example dashboard screen",
        group: "content",
        description: "Legacy dashboard example.",
        noTemplate: true,
        injections: [
          {
            anchor: "sidebar-nav",
            kind: "append",
            priority: 30,
            content: `{
  title: "Example",
  url: "/dashboard/example",
  icon: <LayoutDashboardIcon />,
},`,
            imports: [{ from: "lucide-react", named: ["LayoutDashboardIcon"] }],
          },
        ],
      },
    ];
  }
  const all = {
    connections: unique([...selected.connections, ...request.connections]),
    pages: unique([...selected.pages, ...request.pages]),
    features: unique([...selected.features, ...request.features]),
    eve: unique([...selected.eve, ...request.eve]),
  };
  for (const id of all.connections) {
    if (!Object.hasOwn(catalog.connections, id))
      throw new ResolveError(
        `Unknown integration "${id}". Try list --registry for Eve connections.`,
      );
  }
  if (all.connections.length && !all.features.includes("integrations"))
    all.features.push("integrations");
  if (!all.connections.length && all.features.includes("integrations"))
    throw new ResolveError(
      "Choose a service with --integrations to enable the integrations page.",
    );
  const anchorBodies = readAnchorBodies(catalog.base.root);
  const options = {
    projectName,
    connectName,
    projectTitle:
      typeof metadata.projectTitle === "string"
        ? metadata.projectTitle
        : projectName,
    packageManager: state.packageManager as PackageManager,
    base: catalog.base,
    featureTemplates: catalog.featureTemplates,
    connectionCatalog: catalog.connections,
    basePackageJson: readBaseManifest(catalog.templatesRoot),
    anchorBodies,
  };
  const build = (items: Additions) =>
    plan(resolve(catalog.features, items.features), {
      ...options,
      connections: items.connections,
      pages: items.pages,
    });
  const before = build(selected);
  const after = build(all);
  const added = {
    features: after.features.filter((id) => !before.features.includes(id)),
    connections: all.connections.filter(
      (id) => !selected.connections.includes(id),
    ),
    pages: all.pages.filter((id) => !selected.pages.includes(id)),
    eve: all.eve.filter((id) => !selected.eve.includes(id)),
  };

  const warnings: string[] = [];
  if (added.eve.some((id) => id.startsWith("channel/")))
    warnings.push(
      "Channels use separate provider identities. Complete channel setup and restrict access before deployment.",
    );
  // Dashboard integrations can authorize users independently of Eve. Registry
  // items, in contrast, only run inside an agent.
  if (added.connections.length || added.eve.length) {
    if (!changes.read("agent/agent.ts", "").trim()) {
      if (added.eve.length)
        throw new ResolveError(
          "Eve connections, channels and extensions require agent/agent.ts. Restore the agent before installing registry items.",
        );
      warnings.push(
        "Missing agent/agent.ts. Dashboard connections can be configured, but their agent tools require restoring the agent.",
      );
    }
  }

  const dashboardPages = added.pages.filter((page) =>
    page.startsWith("dashboard/"),
  );
  if (dashboardPages.length || added.connections.length) {
    // A dashboard page relies on the parent layout for access control.
    for (const file of [
      "app/dashboard/layout.tsx",
      "components/site-header.tsx",
    ]) {
      if (!changes.read(file, "").trim())
        throw new ResolveError(
          `Dashboard additions require ${file}. Restore it before adding dashboard routes.`,
        );
    }
  }
  if (added.connections.length) {
    for (const file of [
      "lib/auth/index.ts",
      "lib/auth/issuer.ts",
      "lib/agent/discovery.ts",
    ]) {
      if (!changes.read(file, "").trim())
        throw new ResolveError(
          `Built-in connections require ${file}. Restore it before adding connections.`,
        );
    }
  }

  for (const id of added.connections) {
    if (existsSync(projectPath(root, `agent/connections/${id}.ts`)))
      throw new ResolveError(`An Eve connection already uses the name ${id}.`);
  }

  for (const file of after.files) {
    if (!added.features.includes(file.owner)) continue;
    const template = catalog.featureTemplates.get(file.owner);
    if (!template)
      throw new ResolveError(`Missing template for ${file.owner}.`);
    const source = join(template.root, file.from);
    changes.create(
      file.to,
      file.text
        ? substitute(readFileSync(source, "utf8"), after, file.to)
        : readFileSync(source),
    );
  }

  // Older starters asserted there could never be any other connections.
  // Upgrade only the exact original test, leaving custom tests alone.
  if (
    before.connections.length &&
    added.eve.some((id) => id.startsWith("connection/"))
  ) {
    const file = "tests/integrations.test.mjs";
    const old = changes.read(file, "");
    const template = catalog.featureTemplates.get("integrations");
    if (
      template &&
      createHash("sha256").update(old).digest("hex") ===
        "15389edf0f63041a7a5bf61453f468b1341a1826de5a3f75e890b64fa7b6d88a"
    )
      changes.update(file, readFileSync(join(template.root, file), "utf8"));
  }

  for (const page of added.pages) {
    // Route groups share the same public URL space.
    const app = projectPath(root, "app");
    const groups = readdirSync(app).filter(
      (name) => name.startsWith("(") && name.endsWith(")"),
    );
    for (const prefix of [
      "app",
      ...groups.map((name) => `app/${name}`),
      "public",
    ]) {
      if (existsSync(projectPath(root, `${prefix}/${page}`)))
        throw new ResolveError(`Route /${page} already exists in ${prefix}.`);
    }
  }
  for (const file of after.generated) {
    if (!before.generated.some((old) => old.to === file.to))
      changes.create(file.to, file.contents);
  }

  // Handle layouts before applying runtime hooks such as the billing gate.
  for (const entry of after.anchors) {
    if (entry.anchor !== "nav" && entry.anchor !== "sidebar-nav") continue;
    if (
      before.anchors.some(
        (old) => old.anchor === entry.anchor && old.body === entry.body,
      )
    )
      continue;
    if (!existsSync(projectPath(root, entry.file)))
      detachMissingNavigation(
        changes,
        catalog.base.root,
        before,
        entry.anchor === "sidebar-nav",
        warnings,
      );
  }

  for (const entry of after.anchors) {
    const previous = before.anchors.find(
      (item) => item.anchor === entry.anchor,
    );
    if (previous?.body === entry.body) continue;
    // Links and marketing sections are optional. Never write over custom
    // navigation or relax checks on billing, auth, or other runtime hooks.
    const optional = ["nav", "sidebar-nav", "landing-sections"].includes(
      entry.anchor,
    );
    const current = optional
      ? changes.read(entry.file, "")
      : changes.read(entry.file);
    const source = current.replaceAll("\r\n", "\n");
    const regions = findRegions(source);
    const region = regions.get(entry.anchor);
    // Older generated channels have one quota hook. Keep its admission check
    // when adding billing, while reserving the first-send hook for newer apps.
    const legacyChannel =
      entry.file === "agent/channels/eve.ts" &&
      !regions.has("agent-message-admission") &&
      source.includes(
        'const sessionId = new URL(request.url).pathname.split("/")[4];',
      );
    if (legacyChannel && entry.anchor === "agent-message-admission") {
      const budget = "lib/agent/upload-budget.ts";
      if (!existsSync(projectPath(root, budget)))
        changes.create(budget, readFileSync(join(catalog.base.root, budget)));
      continue;
    }
    if (!region && optional) {
      const routes =
        entry.anchor === "nav"
          ? [
              ...added.pages.filter((page) => !page.startsWith("dashboard/")),
              ...(added.features.includes("blog") ? ["blog"] : []),
              ...(added.features.includes("billing") ? ["pricing"] : []),
            ]
          : [
              ...dashboardPages,
              ...(added.features.includes("integrations")
                ? ["dashboard/integrations"]
                : []),
              ...(added.features.includes("billing")
                ? ["dashboard/billing"]
                : []),
            ];
      const action =
        entry.anchor === "landing-sections"
          ? "The pricing page is available at /pricing."
          : `Add links manually for ${routes.map((route) => `/${route}`).join(", ")}.`;
      warnings.push(
        `Skipped "${entry.anchor}" in ${entry.file} (file or markers missing). ${action}`,
      );
      continue;
    }
    const baseline = previous?.body ?? anchorBodies[entry.anchor]?.body;
    if (!region || region.body !== baseline)
      throw new ResolveError(
        `${entry.file} has a missing or edited "${entry.anchor}" section. Restore the generated section and keep custom code outside its markers.`,
      );
    const body =
      legacyChannel && entry.anchor === "agent-admission"
        ? entry.body.replace(
            'sessionId && (!action || action === "compact")',
            "!/\\/(cancel|end|clear|reset)$/.test(new URL(request.url).pathname)",
          )
        : entry.body;
    const result = applyRegion(
      source,
      entry.anchor,
      body,
      newImports(previous?.imports ?? [], entry.imports),
    );
    changes.update(
      entry.file,
      current.includes("\r\n") ? result.replaceAll("\n", "\r\n") : result,
    );
  }

  if (added.connections.length) {
    const file = "lib/integrations.ts";
    const current = changes.read(file);
    const render = (p: Plan) => {
      let source = p.generated.find((item) => item.to === file)?.contents;
      if (!source) throw new ResolveError(`Missing template for ${file}.`);
      for (const id of before.connections) {
        // Setup replaces placeholder connector UIDs with values assigned by Connect.
        const uid = catalogConnectorUid(current, id);
        if (uid) source = rewriteCatalogConnector(source, id, uid) ?? source;
      }
      return source;
    };
    if (current.replaceAll("\r\n", "\n") !== render(before))
      throw new ResolveError(
        `${file} has custom edits. Restore the generated catalog before adding integrations. Connector UIDs can stay.`,
      );
    const updated = render(after);
    changes.update(
      file,
      current.includes("\r\n") ? updated.replaceAll("\n", "\r\n") : updated,
    );
  }

  const install = mergePackage(manifest, before, after);
  if (install) changes.update("package.json", json(manifest));
  if (state.packageManager === "pnpm" && (install || added.eve.length)) {
    const file = "pnpm-workspace.yaml";
    if (changes.read(file, "") === LEGACY_PNPM_WORKSPACE)
      changes.update(file, PNPM_WORKSPACE);
  }
  const example = ".env.example";
  const extra = after.env.filter(
    (variable) => !before.env.some((old) => old.key === variable.key),
  );
  if (extra.length) {
    const env = changes.read(example, "");
    const missing = extra.filter(
      (variable) =>
        !new RegExp(`^\\s*(?:#\\s*)?${variable.key}\\s*=`, "m").test(env),
    );
    if (missing.length)
      changes.update(
        example,
        `${env.trimEnd()}\n\n${renderEnvExample(missing, false)}`,
      );
  }
  if (added.features.length || added.connections.length) {
    const setup = changes.read("SETUP.md", "");
    const updated = renderSetupDoc(after, catalog);
    if (!setup || setup === renderSetupDoc(before, catalog))
      changes.update("SETUP.md", updated);
    else
      changes.update(
        "SETUP.md",
        setup.trimEnd() +
          "\n\n## Added with ai-startup\n\n" +
          [...added.features, ...added.connections].join(", ") +
          ". Run `npx ai-startup setup` for remaining steps.\n",
      );
  }
  if (added.features.length || added.connections.length || added.pages.length)
    changes.update(
      stateFile,
      json({
        ...metadata,
        mode: after.mode,
        features: after.features,
        connections: after.connections,
        pages: all.pages,
      }),
    );
  return { added, files: changes.files, install, warnings };
}

export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
