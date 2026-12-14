// Pure feature resolution: validation, transitive closure, cycle detection,
// deterministic ordering, and every conflict check. No I/O, no writes, no
// clock. Every failure throws a ResolveError naming the features involved,
// because a silently repaired selection is how generators start lying.

import {
  ANCHORS,
  type EnvVar,
  type Feature,
  ResolveError,
} from "@ai-startup/feature-kit";

export interface ResolvedSet {
  /** Topologically sorted, alphabetical on ties. */
  order: string[];
  features: Feature[];
  /** Pulled in by `requires`, not chosen by the user. Surfaced in the UI. */
  addedByDependency: string[];
  /** Installed regardless of selection. */
  forced: string[];
}

const ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function validateCatalog(catalog: Feature[]): Map<string, Feature> {
  const byId = new Map<string, Feature>();
  for (const feature of catalog) {
    if (!ID_PATTERN.test(feature.id)) {
      throw new ResolveError(`Feature id "${feature.id}" is not kebab-case.`, [
        feature.id,
      ]);
    }
    if (byId.has(feature.id)) {
      throw new ResolveError(`Duplicate feature id "${feature.id}".`, [
        feature.id,
      ]);
    }
    for (const injection of feature.injections ?? []) {
      if (!ANCHORS.includes(injection.anchor)) {
        throw new ResolveError(
          `Feature "${feature.id}" injects into unknown anchor "${injection.anchor}".`,
          [feature.id],
        );
      }
      if (
        injection.kind === "wrap" &&
        !injection.content.includes("$children")
      ) {
        throw new ResolveError(
          `Feature "${feature.id}" has a wrap injection without a $children placeholder.`,
          [feature.id],
        );
      }
    }
    for (const variable of feature.env ?? []) {
      if (variable.source === "generated" && !variable.generate) {
        throw new ResolveError(
          `Feature "${feature.id}" declares generated env "${variable.key}" without a generator.`,
          [feature.id],
        );
      }
    }
    byId.set(feature.id, feature);
  }
  for (const feature of catalog) {
    for (const required of feature.requires ?? []) {
      if (!byId.has(required)) {
        throw new ResolveError(
          `Feature "${feature.id}" requires unknown feature "${required}".`,
          [feature.id, required],
        );
      }
    }
  }
  return byId;
}

export function resolve(catalog: Feature[], selected: string[]): ResolvedSet {
  const byId = validateCatalog(catalog);

  for (const id of selected) {
    if (!byId.has(id)) {
      const near = [...byId.keys()].filter((known) =>
        known.startsWith(id.slice(0, 3)),
      );
      const suggestion =
        near.length > 0 ? ` Did you mean: ${near.join(", ")}?` : "";
      throw new ResolveError(`Unknown feature "${id}".${suggestion}`, [id]);
    }
  }

  const forced = catalog.filter((feature) => feature.forced).map((f) => f.id);
  const chosen = new Set<string>([...selected, ...forced]);

  // Transitive closure over `requires`.
  const addedByDependency = new Set<string>();
  const queue = [...chosen];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const required of byId.get(id)!.requires ?? []) {
      if (!chosen.has(required)) {
        chosen.add(required);
        if (!selected.includes(required)) addedByDependency.add(required);
        queue.push(required);
      }
    }
  }

  // Cycle detection with explicit path reporting.
  const state = new Map<string, "grey" | "black">();
  const path: string[] = [];
  const visit = (id: string) => {
    const mark = state.get(id);
    if (mark === "black") return;
    if (mark === "grey") {
      const start = path.indexOf(id);
      throw new ResolveError(
        `Dependency cycle: ${[...path.slice(start), id].join(" -> ")}`,
        path.slice(start),
      );
    }
    state.set(id, "grey");
    path.push(id);
    for (const required of [...(byId.get(id)!.requires ?? [])].sort()) {
      if (chosen.has(required)) visit(required);
    }
    path.pop();
    state.set(id, "black");
  };
  for (const id of [...chosen].sort()) visit(id);

  // Topological sort, alphabetical on ties. Determinism is what makes the plan
  // comparable across runs, so ties are never left to insertion order.
  const order: string[] = [];
  const placed = new Set<string>();
  const place = (id: string) => {
    if (placed.has(id)) return;
    for (const required of [...(byId.get(id)!.requires ?? [])].sort()) {
      if (chosen.has(required)) place(required);
    }
    placed.add(id);
    order.push(id);
  };
  for (const id of [...chosen].sort()) place(id);

  const features = order.map((id) => byId.get(id)!);

  checkEnvConflicts(features);
  checkDependencyConflicts(features);
  checkScriptConflicts(features);

  return {
    order,
    features,
    addedByDependency: [...addedByDependency].sort(),
    forced: [...forced].sort(),
  };
}

function sameEnvVar(a: EnvVar, b: EnvVar): boolean {
  return (
    a.source === b.source &&
    a.required === b.required &&
    a.generate === b.generate &&
    a.example === b.example &&
    a.description === b.description
  );
}

function checkEnvConflicts(features: Feature[]) {
  const owner = new Map<string, { feature: string; variable: EnvVar }>();
  for (const feature of features) {
    for (const variable of feature.env ?? []) {
      const existing = owner.get(variable.key);
      if (existing && !sameEnvVar(existing.variable, variable)) {
        throw new ResolveError(
          `Features "${existing.feature}" and "${feature.id}" declare incompatible definitions of ${variable.key}.`,
          [existing.feature, feature.id],
        );
      }
      if (!existing) owner.set(variable.key, { feature: feature.id, variable });
    }
  }
}

function checkDependencyConflicts(features: Feature[]) {
  for (const field of ["dependencies", "devDependencies"] as const) {
    const owner = new Map<string, { feature: string; range: string }>();
    for (const feature of features) {
      for (const [name, range] of Object.entries(feature[field] ?? {})) {
        const existing = owner.get(name);
        if (existing && existing.range !== range) {
          throw new ResolveError(
            `Features "${existing.feature}" and "${feature.id}" pin ${name} to different versions (${existing.range} vs ${range}).`,
            [existing.feature, feature.id],
          );
        }
        if (!existing) owner.set(name, { feature: feature.id, range });
      }
    }
  }
}

function checkScriptConflicts(features: Feature[]) {
  const owner = new Map<string, { feature: string; body: string }>();
  for (const feature of features) {
    for (const [name, body] of Object.entries(feature.scripts ?? {})) {
      const existing = owner.get(name);
      if (existing && existing.body !== body) {
        throw new ResolveError(
          `Features "${existing.feature}" and "${feature.id}" define different "${name}" scripts.`,
          [existing.feature, feature.id],
        );
      }
      if (!existing) owner.set(name, { feature: feature.id, body });
    }
  }
}
