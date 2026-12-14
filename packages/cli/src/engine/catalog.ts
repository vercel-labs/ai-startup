// Catalog loading: the one place that reads the filesystem before planning.
// It walks each template directory once and hands the resolver and planner a
// plain inventory, so those stay pure and testable.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Feature, ResolveError } from "@ai-startup/feature-kit";
import { connections } from "../catalog/connections.ts";
import { features } from "../catalog/features.ts";
import { assertSafeRelative } from "./paths.ts";

export interface TemplateInventory {
  /** Absolute path of the template root. */
  root: string;
  /** Template-relative POSIX paths, sorted. */
  files: string[];
}

export interface Catalog {
  features: Feature[];
  connections: typeof connections;
  templatesRoot: string;
  base: TemplateInventory;
  /** Feature id -> inventory. Absent for `noTemplate` features. */
  featureTemplates: Map<string, TemplateInventory>;
}

/** Names that must never ship inside a template directory. */
const FORBIDDEN = new Set([
  ".env",
  ".env.local",
  ".env.development.local",
  ".env.production.local",
  ".vercel",
  ".eve",
  ".output",
  ".next",
  ".turbo",
  "node_modules",
  ".git",
  "tsconfig.tsbuildinfo",
]);

export function templatesRoot(): string {
  // dist/index.js -> packages/cli/templates
  return fileURLToPath(new URL("../templates/", import.meta.url));
}

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (relative: string) => {
    const absolute = relative === "" ? root : join(root, relative);
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      if (FORBIDDEN.has(entry.name)) {
        throw new ResolveError(
          `Template directory ${root} contains forbidden entry "${entry.name}".`,
        );
      }
      const next = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        throw new ResolveError(
          `Template ${root} contains a symlink at "${next}".`,
        );
      }
      if (entry.isDirectory()) {
        visit(next);
        continue;
      }
      if (!entry.isFile()) {
        throw new ResolveError(
          `Template ${root} contains a non-file at "${next}".`,
        );
      }
      assertSafeRelative(next);
      out.push(next);
    }
  };
  visit("");
  return out.sort();
}

function inventory(root: string): TemplateInventory {
  return { root, files: walk(root) };
}

function exists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function loadCatalog(root = templatesRoot()): Catalog {
  const baseRoot = join(root, "base");
  if (!exists(baseRoot)) {
    throw new ResolveError(
      `Base template is missing at ${baseRoot}. The package is incomplete.`,
    );
  }
  const featureTemplates = new Map<string, TemplateInventory>();
  for (const feature of features) {
    if (feature.noTemplate) continue;
    const dir = join(root, "features", feature.templateDir ?? feature.id);
    if (!exists(dir)) {
      throw new ResolveError(
        `Feature "${feature.id}" declares template files but ${dir} does not exist.`,
        [feature.id],
      );
    }
    featureTemplates.set(feature.id, inventory(dir));
  }
  return {
    features,
    connections,
    templatesRoot: root,
    base: inventory(baseRoot),
    featureTemplates,
  };
}
