// Reads the two things the planner needs from disk but must not discover
// itself: the base app manifest and the current body of each anchor region.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Anchor } from "@ai-startup/feature-kit";
import { ResolveError } from "@ai-startup/feature-kit";
import { findRegions } from "./inject.ts";
import { ANCHOR_FILES } from "./plan.ts";

export interface BaseManifest {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  engines?: Record<string, string>;
}

export function readBaseManifest(templatesRoot: string): BaseManifest {
  const path = join(templatesRoot, "app-package.json");
  const parsed = JSON.parse(
    readFileSync(path, "utf8"),
  ) as Partial<BaseManifest>;
  return {
    dependencies: parsed.dependencies ?? {},
    devDependencies: parsed.devDependencies ?? {},
    scripts: parsed.scripts ?? {},
    engines: parsed.engines,
  };
}

/**
 * Snapshots every anchor region in the base template. A base file that names
 * an anchor the catalog does not know about is a packaging bug, not a warning.
 */
export function readAnchorBodies(
  baseRoot: string,
): Partial<Record<Anchor, { body: string; indent: string }>> {
  const bodies: Partial<Record<Anchor, { body: string; indent: string }>> = {};
  const seen = new Set<string>();
  for (const [anchor, file] of Object.entries(ANCHOR_FILES) as Array<
    [Anchor, string]
  >) {
    if (seen.has(file)) continue;
    seen.add(file);
    let source: string;
    try {
      source = readFileSync(join(baseRoot, file), "utf8");
    } catch {
      continue;
    }
    for (const [name, region] of findRegions(source)) {
      if (!(name in ANCHOR_FILES)) {
        throw new ResolveError(
          `Base file ${file} declares unknown anchor "${name}".`,
        );
      }
      if (ANCHOR_FILES[name as Anchor] !== file) {
        throw new ResolveError(
          `Anchor "${name}" belongs to ${ANCHOR_FILES[name as Anchor]} but appears in ${file}.`,
        );
      }
      bodies[name as Anchor] = { body: region.body, indent: region.indent };
    }
    void anchor;
  }
  return bodies;
}
